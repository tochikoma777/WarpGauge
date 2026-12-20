"""warp-gauge command line: probe, run and serve."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

from .adapters import ADAPTERS, adapter_invoke
from .canonical import canonical_json, content_id
from .components import COMPONENTS, get_component, shape_for, shape_matrix_id
from .correctness import (
    evaluate_dtype,
    shape_supported,
    skipped_dtype_report,
    validate_report,
)
from .diagnosis import (
    DiagnosticStore,
    build_report,
    capture_nsight,
    capture_timeline,
    probe_tool,
    run_class_for,
)
from .environment import probe_environment
from .errors import ContractError
from .local_cuda import local_cuda_invoke
from .manifest import implementation_id
from .measure import protocol_for, run_session
from .records import ArtifactStore, RecordStore, new_record, now_rfc3339, uuid7
from .retrieval import (
    RetrievalStore,
    build_candidate,
    built_manifest,
    external_invoke,
    load_candidate_file,
)

DEFAULT_DATA = Path("tmp/runs")


def _git_commit() -> str:
    try:
        result = subprocess.run(
            ["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True
        )
        return result.stdout.strip() or "unknown"
    except Exception:
        return "unknown"


def _write_artifact(
    store: ArtifactStore, path: str, payload: Any, media_type: str = "application/json"
) -> dict[str, Any]:
    data = canonical_json(payload).encode("utf-8")
    return store.put_bytes(path, data, media_type)


def _append_manifest(data_dir: Path, manifest: dict[str, Any]) -> None:
    path = data_dir / "manifests.jsonl"
    path.parent.mkdir(parents=True, exist_ok=True)
    impl_id = implementation_id(manifest)
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip() and json.loads(line).get("impl_id") == impl_id:
                return
    with path.open("a", encoding="utf-8") as handle:
        handle.write(canonical_json({"impl_id": impl_id, "manifest": manifest}))
        handle.write("\n")


def command_probe(args: argparse.Namespace) -> int:
    environment = probe_environment()
    if args.json:
        print(json.dumps(environment, ensure_ascii=False, indent=2))
    else:
        for key in (
            "gpu",
            "sm",
            "driver",
            "toolkit",
            "pytorch",
            "triton",
            "docker",
            "nsight_systems",
            "nsight_compute",
            "env_id",
        ):
            print(f"{key}: {environment[key]}")
        if environment["unavailable_reasons"]:
            print("unavailable_reasons:")
            for key, reason in environment["unavailable_reasons"].items():
                print(f"  {key}: {reason}")
    return 0


def _load_recipe(path: Path) -> dict[str, Any]:
    recipe = json.loads(path.read_text(encoding="utf-8"))
    required = {"component", "shape_id", "dtype", "seed", "distribution"}
    missing = required - set(recipe)
    if missing:
        raise SystemExit(f"recipe missing fields: {sorted(missing)}")
    if recipe["component"] not in COMPONENTS:
        raise SystemExit(
            f"unsupported component: {recipe['component']} "
            f"(expected one of {sorted(COMPONENTS)})"
        )
    return recipe


def _shape(component: str, shape_id: str) -> dict[str, Any]:
    return shape_for(component, shape_id)


def _adapter_from_build(data_dir: Path, build_artifact_id: str) -> dict[str, Any]:
    store = RetrievalStore(data_dir)
    build = store.builds.get(build_artifact_id)
    if build is None:
        raise SystemExit(f"unknown build artifact: {build_artifact_id}")
    if build["status"] != "built":
        raise SystemExit(f"build artifact {build_artifact_id} has status {build['status']}")
    manifest = built_manifest(data_dir, build_artifact_id)
    candidate_id = manifest.get("extensions", {}).get("candidate_id")
    if candidate_id and store.decisions.status(candidate_id) != "approved":
        raise SystemExit(f"candidate {candidate_id} is not approved for measurement")
    extension_data = manifest.get("extensions", {})
    if extension_data.get("external"):
        invoke = external_invoke(data_dir, build_artifact_id, manifest)
    elif extension_data.get("local_cuda"):
        invoke = local_cuda_invoke(data_dir, build_artifact_id, manifest)
    else:
        invoke = adapter_invoke(manifest["adapter_version"])
    return {
        "manifest": manifest,
        "invoke": invoke,
        "adapter_version": manifest["adapter_version"],
    }


def command_run(args: argparse.Namespace) -> int:
    recipe = _load_recipe(Path(args.recipe))
    component = recipe["component"]
    spec = get_component(component)
    shape = _shape(component, recipe["shape_id"])
    dtype = recipe["dtype"]
    seed = int(recipe.get("seed", 0))
    distribution = recipe.get("distribution", "normal")
    requested = recipe.get("adapters")
    adapters = (
        [
            item
            for item in ADAPTERS
            if item["adapter_version"] in requested
            and item["manifest"]["component"] == component
        ]
        if requested
        else [item for item in ADAPTERS if item["manifest"]["component"] == component]
    )
    if args.build_artifact:
        adapters = [_adapter_from_build(Path(args.data), args.build_artifact)]
    if not adapters:
        raise SystemExit("no matching adapters")
    if not args.no_gate:
        pass  # the gate is mandatory; the flag exists only to reject it

    data_dir = Path(args.data)
    data_dir.mkdir(parents=True, exist_ok=True)
    records = RecordStore(data_dir)
    artifacts = ArtifactStore(data_dir)
    environment = probe_environment()
    _write_artifact(artifacts, "environment.json", environment)

    protocol = protocol_for(component)
    reports: dict[str, dict[str, dict[str, Any]]] = {}
    passing: list[dict[str, Any]] = []
    for adapter in adapters:
        manifest = adapter["manifest"]
        impl_id = implementation_id(manifest)
        impl_reports: dict[str, dict[str, Any]] = {}
        declared = set(manifest.get("dtype_support") or [])
        constraints = manifest.get("shape_constraints") or {}
        unsupported_shapes = {
            item["shape_id"]: "shape not declared in manifest shape_constraints"
            for item in spec.shapes
            if not shape_supported(item, constraints)
        }
        ok = dtype in declared and shape["shape_id"] not in unsupported_shapes
        for gate_dtype in ("fp32", "fp16", "bf16"):
            if gate_dtype not in declared:
                report = skipped_dtype_report(
                    impl_id=impl_id,
                    dtype=gate_dtype,
                    component=component,
                    reference_name=spec.reference_id,
                    shape_matrix_id_value=shape_matrix_id(component, seed),
                    tolerances=spec.tolerances,
                    tolerance_scope=spec.tolerance_scope,
                )
            else:
                report = evaluate_dtype(
                    impl_id=impl_id,
                    dtype=gate_dtype,
                    candidate=adapter["invoke"],
                    seed=0,
                    shapes=spec.shapes,
                    reference=spec.reference,
                    inputs=spec.generate,
                    call_kwargs=spec.call_kwargs,
                    tolerances=spec.tolerances,
                    input_names=spec.input_names,
                    component=component,
                    reference_name=spec.reference_id,
                    shape_matrix_id_value=shape_matrix_id(component, seed),
                    tolerance_scope=spec.tolerance_scope,
                    unsupported_shapes=unsupported_shapes,
                )
            validate_report(report)
            impl_reports[gate_dtype] = report
            if gate_dtype in declared and report["status"] != "passed":
                ok = False
        reports[impl_id] = impl_reports
        if ok:
            passing.append(adapter)
        else:
            print(
                f"gate failed for {adapter['adapter_version']}: "
                f"{ {d: r['status'] for d, r in impl_reports.items()} }",
                file=sys.stderr,
            )

    if not passing:
        print("no adapter passed the correctness gate; no timing record written", file=sys.stderr)
        return 2

    started_at = now_rfc3339()
    session = run_session(
        passing,
        component=component,
        shape=shape,
        dtype=dtype,
        seed=seed,
        distribution=distribution,
        protocol=protocol,
    )
    finished_at = now_rfc3339()

    output: list[dict[str, Any]] = []
    for adapter in passing:
        impl_id = implementation_id(adapter["manifest"])
        result = session["results"][impl_id]
        run_id = uuid7()
        report = reports[impl_id][dtype]
        correctness_artifact = _write_artifact(
            artifacts, f"runs/{run_id}/correctness.json", reports[impl_id]
        )
        samples_artifact = _write_artifact(
            artifacts, f"runs/{run_id}/samples.json", result["samples"]
        )
        manifest_artifact = _write_artifact(
            artifacts, f"runs/{run_id}/manifest.json", adapter["manifest"]
        )
        record = new_record(
            impl_id=impl_id,
            run_class="timing",
            protocol_id=protocol["protocol_id"],
            shape_matrix_id=shape_matrix_id(component, seed),
            input_trace_hash=session["input_trace_hash"],
            env_fingerprint_id=environment["env_id"],
            code_version=_git_commit(),
            config_hash=session["config_hash"],
            seed=seed,
            adapter_version=adapter["adapter_version"],
            status="succeeded",
            raw_artifacts=[
                correctness_artifact,
                samples_artifact,
                manifest_artifact,
            ],
            samples=result["samples"],
            error_summary=None,
            lineage={
                "source_commit": adapter["manifest"].get("source_commit"),
                "build_artifact_id": adapter["manifest"].get("build_artifact_id"),
                "reference_id": report["reference_id"],
                "correctness_report_id": report["report_id"],
                "parent_record_hashes": [],
            },
            extensions={
                "visibility": adapter["manifest"]["visibility"],
                "component": component,
                "dtype": dtype,
                "shape_id": shape["shape_id"],
                "gate_status": report["status"],
                "distribution": distribution,
                **(
                    {
                        "revision_id": adapter["manifest"]["extensions"][
                            "revision_id"
                        ]
                    }
                    if isinstance(
                        adapter["manifest"].get("extensions", {}).get("revision_id"),
                        str,
                    )
                    else {}
                ),
            },
            run_id=run_id,
            started_at=started_at,
            finished_at=finished_at,
        )
        records.append(record)
        _append_manifest(data_dir, adapter["manifest"])
        output.append(
            {
                "impl_id": impl_id,
                "adapter_version": adapter["adapter_version"],
                "run_id": run_id,
                "record_hash": record["record_hash"],
                "sample_count": len(result["samples"]),
                "round_count": result["summary"]["round_count"],
                "median_ms": result["summary"]["median_of_round_medians"],
                "p95_ms": result["summary"]["median_of_round_p95"],
                "path": str(data_dir / "records.jsonl"),
            }
        )

    print(json.dumps({"gate": "passed", "runs": output}, ensure_ascii=False, indent=2))
    return 0


def command_diagnose(args: argparse.Namespace) -> int:
    recipe = _load_recipe(Path(args.recipe))
    component = recipe["component"]
    shape = _shape(component, recipe["shape_id"])
    dtype = recipe["dtype"]
    seed = int(recipe.get("seed", 0))
    distribution = recipe.get("distribution", "normal")

    data_dir = Path(args.data)
    data_dir.mkdir(parents=True, exist_ok=True)
    records = RecordStore(data_dir)
    diagnostics = DiagnosticStore(data_dir)
    artifacts = ArtifactStore(data_dir)

    parent = records.get(args.parent_run)
    if parent is None:
        raise SystemExit(f"parent run not found: {args.parent_run}")
    if parent["run_class"] != "timing":
        raise SystemExit("diagnose requires a timing parent run")
    if parent["status"] != "succeeded":
        raise SystemExit("diagnose requires a succeeded parent run")
    extensions = parent.get("extensions", {})
    parent_component = extensions.get("component", "attention")
    if parent_component != component:
        raise SystemExit("recipe component does not match the parent run")
    if extensions.get("dtype") != dtype:
        raise SystemExit("recipe dtype does not match the parent run")
    if extensions.get("shape_id") != shape["shape_id"]:
        raise SystemExit("recipe shape_id does not match the parent run")
    parent_distribution = extensions.get("distribution")
    if parent_distribution and parent_distribution != distribution:
        raise SystemExit("recipe distribution does not match the parent run")

    adapter = next(
        (
            item
            for item in ADAPTERS
            if item["adapter_version"] == parent["adapter_version"]
        ),
        None,
    )
    if adapter is None:
        raise SystemExit(f"adapter not available: {parent['adapter_version']}")

    environment = probe_environment()
    run_id = uuid7()
    started_at = now_rfc3339()
    env_ref = _write_artifact(
        artifacts, f"runs/{run_id}/environment.json", environment
    )
    manifest_ref = _write_artifact(
        artifacts, f"runs/{run_id}/manifest.json", adapter["manifest"]
    )
    lineage = {
        "source_commit": adapter["manifest"].get("source_commit"),
        "build_artifact_id": adapter["manifest"].get("build_artifact_id"),
        "reference_id": parent["lineage"].get("reference_id"),
        "correctness_report_id": parent["lineage"].get("correctness_report_id"),
        "parent_record_hashes": [parent["record_hash"]],
    }
    common = {
        "impl_id": parent["impl_id"],
        "protocol_id": parent["protocol_id"],
        "shape_matrix_id": parent["shape_matrix_id"],
        "env_fingerprint_id": environment["env_id"],
        "code_version": _git_commit(),
        "seed": seed,
        "adapter_version": adapter["adapter_version"],
        "lineage": lineage,
    }

    if args.tool in {"nsys", "ncu"}:
        capture = capture_nsight(
            args.tool,
            adapter_version=adapter["adapter_version"],
            component=component,
            shape=shape,
            dtype=dtype,
            seed=seed,
            distribution=distribution,
            iterations=args.iterations,
            warmup=args.warmup,
            work_dir=data_dir / "runs" / run_id / f"{args.tool}_work",
        )
        config_hash = content_id(
            {
                "tool": args.tool,
                "parent_record_hash": parent["record_hash"],
                "shape": shape,
                "dtype": dtype,
                "seed": seed,
                "distribution": distribution,
            }
        )
        extensions = {
            "visibility": adapter["manifest"]["visibility"],
            "component": component,
            "dtype": dtype,
            "shape_id": shape["shape_id"],
            "distribution": distribution,
            "tool": args.tool,
            "parent_run_id": parent["run_id"],
        }
        if not capture["available"]:
            reason = capture["reason"] or f"{args.tool} diagnostics not available"
            report = build_report(
                run_id=run_id,
                tool=args.tool,
                version=capture["version"],
                window_filter={"kind": "not_run", "reason": reason},
                metrics=capture["metrics"],
                status="not_available",
                reason=reason,
            )
            report_ref = _write_artifact(
                artifacts, f"runs/{run_id}/diagnostic_report.json", report
            )
            raw_artifacts = [env_ref, manifest_ref, report_ref]
            if capture.get("raw_output"):
                raw_artifacts.append(
                    artifacts.put_bytes(
                        f"runs/{run_id}/{args.tool}_raw.log",
                        capture["raw_output"].encode("utf-8"),
                        "text/plain",
                    )
                )
            tool_available = capture["metrics"].get("tool_available")
            record_status = "skipped" if tool_available is False else "failed"
            record = new_record(
                run_class=run_class_for(args.tool),
                config_hash=config_hash,
                status=record_status,
                input_trace_hash=parent["input_trace_hash"],
                raw_artifacts=raw_artifacts,
                samples=[],
                error_summary={
                    "stage": "diagnose",
                    "code": (
                        "tool_not_available"
                        if record_status == "skipped"
                        else "diagnostic_capture_failed"
                    ),
                    "message": reason,
                },
                extensions=extensions,
                run_id=run_id,
                started_at=started_at,
                finished_at=now_rfc3339(),
                **common,
            )
            records.append(record)
            diagnostics.append(report)
            print(
                json.dumps(
                    {
                        "diagnosis": {
                            "run_id": run_id,
                            "diag_id": report["diag_id"],
                            "tool": args.tool,
                            "status": report["status"],
                            "reason": report["reason"],
                            "rule_hits": report["rule_hits"],
                        },
                        "path": str(data_dir / "diagnostics.jsonl"),
                    },
                    ensure_ascii=False,
                    indent=2,
                )
            )
            return 0

        report = build_report(
            run_id=run_id,
            tool=args.tool,
            version=capture["version"],
            window_filter=capture["window_filter"],
            metrics=capture["metrics"],
            status="available",
            reason=None,
        )
        profile_ref = _write_artifact(
            artifacts,
            f"runs/{run_id}/{capture['artifact_path']}",
            capture["artifact"],
        )
        report_ref = _write_artifact(
            artifacts, f"runs/{run_id}/diagnostic_report.json", report
        )
        raw_artifacts = [env_ref, manifest_ref, profile_ref, report_ref]
        if capture.get("raw_output"):
            raw_artifacts.append(
                artifacts.put_bytes(
                    f"runs/{run_id}/{args.tool}_raw.log",
                    capture["raw_output"].encode("utf-8"),
                    "text/plain",
                )
            )
        record = new_record(
            run_class=run_class_for(args.tool),
            config_hash=config_hash,
            status="succeeded",
            input_trace_hash=parent["input_trace_hash"],
            raw_artifacts=raw_artifacts,
            samples=capture["samples"],
            error_summary=None,
            extensions=extensions,
            run_id=run_id,
            started_at=started_at,
            finished_at=now_rfc3339(),
            **common,
        )
        records.append(record)
        diagnostics.append(report)
        print(
            json.dumps(
                {
                    "diagnosis": {
                        "run_id": run_id,
                        "diag_id": report["diag_id"],
                        "tool": args.tool,
                        "status": report["status"],
                        "metrics": report["metrics"],
                        "rule_hits": report["rule_hits"],
                    },
                    "path": str(data_dir / "diagnostics.jsonl"),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return 0

    try:
        capture = capture_timeline(
            adapter["invoke"],
            component=component,
            shape=shape,
            dtype=dtype,
            seed=seed,
            distribution=distribution,
            iterations=args.iterations,
            warmup=args.warmup,
        )
    except Exception as exc:
        record = new_record(
            run_class="timeline",
            config_hash=content_id(
                {
                    "tool": args.tool,
                    "parent_record_hash": parent["record_hash"],
                    "iterations": args.iterations,
                    "warmup": args.warmup,
                    "shape": shape,
                    "dtype": dtype,
                    "seed": seed,
                    "distribution": distribution,
                }
            ),
            status="failed",
            input_trace_hash=parent["input_trace_hash"],
            raw_artifacts=[env_ref, manifest_ref],
            samples=[],
            error_summary={
                "stage": "diagnose",
                "code": "timeline_failed",
                "message": str(exc),
            },
            extensions={
                "visibility": adapter["manifest"]["visibility"],
                "component": component,
                "dtype": dtype,
                "shape_id": shape["shape_id"],
                "distribution": distribution,
                "tool": args.tool,
                "parent_run_id": parent["run_id"],
            },
            run_id=run_id,
            started_at=started_at,
            finished_at=now_rfc3339(),
            **common,
        )
        records.append(record)
        print(
            json.dumps(
                {
                    "diagnosis": {"run_id": run_id, "status": "failed", "reason": str(exc)},
                    "path": str(data_dir / "records.jsonl"),
                },
                ensure_ascii=False,
                indent=2,
            ),
            file=sys.stderr,
        )
        return 2

    report = build_report(
        run_id=run_id,
        tool=capture["tool"],
        version=capture["version"],
        window_filter=capture["timeline"]["window_filter"],
        metrics=capture["metrics"],
        status="available",
        reason=None,
    )
    timeline_ref = _write_artifact(
        artifacts, f"runs/{run_id}/timeline.json", capture["timeline"]
    )
    report_ref = _write_artifact(
        artifacts, f"runs/{run_id}/diagnostic_report.json", report
    )
    record = new_record(
        run_class=run_class_for(capture["tool"]),
        config_hash=content_id(
            {
                "tool": capture["tool"],
                "parent_record_hash": parent["record_hash"],
                "iterations": args.iterations,
                "warmup": args.warmup,
                "shape": shape,
                "dtype": dtype,
                "seed": seed,
                "distribution": distribution,
            }
        ),
        status="succeeded",
        input_trace_hash=capture["input_trace_hash"],
        raw_artifacts=[env_ref, manifest_ref, timeline_ref, report_ref],
        samples=capture["samples"],
        error_summary=None,
        extensions={
            "visibility": adapter["manifest"]["visibility"],
            "component": component,
            "dtype": dtype,
            "shape_id": shape["shape_id"],
            "distribution": distribution,
            "tool": capture["tool"],
            "parent_run_id": parent["run_id"],
        },
        run_id=run_id,
        started_at=started_at,
        finished_at=now_rfc3339(),
        **common,
    )
    records.append(record)
    diagnostics.append(report)
    print(
        json.dumps(
            {
                "diagnosis": {
                    "run_id": run_id,
                    "diag_id": report["diag_id"],
                    "tool": report["tool"],
                    "status": report["status"],
                    "metrics": report["metrics"],
                    "rule_hits": report["rule_hits"],
                },
                "path": str(data_dir / "diagnostics.jsonl"),
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


def _contract_error(exc: ContractError) -> int:
    print(
        json.dumps({"error": exc.to_dict()}, ensure_ascii=False, indent=2),
        file=sys.stderr,
    )
    return 2


def command_candidate(args: argparse.Namespace) -> int:
    store = RetrievalStore(Path(args.data))
    try:
        if args.candidate_command == "submit":
            card, created = store.submit(load_candidate_file(Path(args.file)))
            print(
                json.dumps(
                    {
                        "candidate": card,
                        "gate_status": store.decisions.status(card["candidate_id"]),
                        "created": created,
                        "path": str(store.candidates.path),
                    },
                    ensure_ascii=False,
                    indent=2,
                )
            )
        else:
            decision, created = store.decide(
                args.candidate_id,
                decision=args.decision,
                reason=args.reason,
                decided_by=args.by,
            )
            print(
                json.dumps(
                    {
                        "decision": decision,
                        "gate_status": store.decisions.status(decision["candidate_id"]),
                        "created": created,
                        "path": str(store.decisions.path),
                    },
                    ensure_ascii=False,
                    indent=2,
                )
            )
    except ContractError as exc:
        return _contract_error(exc)
    return 0


def command_build(args: argparse.Namespace) -> int:
    try:
        build = build_candidate(Path(args.data), args.candidate_id)
        output: dict[str, Any] = dict(build)
        if build["status"] == "built":
            output["manifest_impl_id"] = implementation_id(
                built_manifest(Path(args.data), build["build_artifact_id"])
            )
        output["path"] = str(Path(args.data) / "builds.jsonl")
        print(json.dumps(output, ensure_ascii=False, indent=2))
    except ContractError as exc:
        return _contract_error(exc)
    return 0


def command_serve(args: argparse.Namespace) -> int:
    import uvicorn

    from .api import create_app

    app = create_app(Path(args.data))
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")
    return 0


def _load_json_recipe(path: str) -> dict[str, Any]:
    return _load_recipe(Path(path))


def command_revision(args: argparse.Namespace) -> int:
    from .evaluations import (
        create_label,
        evaluate_revision,
        get_evaluation,
        list_evaluations,
    )
    from .previews import run_preview
    from .revisions import RevisionStore

    root = Path(args.data)
    try:
        if args.revision_command == "save":
            path = Path(args.file).read_text(encoding="utf-8")
            record, created = RevisionStore(root).create(
                {
                    "impl_id": args.impl_id,
                    "files": {args.path: path},
                    "created_by": args.created_by,
                    "source": "cli",
                    "parent_revision_id": args.parent_revision_id,
                    "visibility": args.visibility,
                }
            )
            print(
                json.dumps(
                    {"created": created, "revision": record},
                    ensure_ascii=False,
                    indent=2,
                )
            )
        elif args.revision_command == "list":
            store = RevisionStore(root)
            entries = store.list_entries(
                component=args.component, include_private=args.include_private
            )
            print(json.dumps(entries, ensure_ascii=False, indent=2))
        elif args.revision_command == "preview":
            store = RevisionStore(root)
            record = store.get(args.revision_id)
            if record is None:
                raise SystemExit(f"revision not found: {args.revision_id}")
            preview = run_preview(
                root,
                record,
                _load_json_recipe(args.recipe),
                requested_by=args.requested_by,
                timeout_seconds=args.timeout,
            )
            print(json.dumps(preview, ensure_ascii=False, indent=2))
        elif args.revision_command == "evaluate":
            evaluation = evaluate_revision(
                root,
                args.revision_id,
                _load_json_recipe(args.recipe),
                approved_by=args.approved_by,
                requested_by=args.requested_by,
                reason=args.reason,
            )
            print(json.dumps(evaluation, ensure_ascii=False, indent=2))
        elif args.revision_command == "label":
            label, created = create_label(
                root,
                args.evaluation_id,
                label=args.label,
                labeler=args.labeler,
                reason=args.reason,
                include_private=True,
            )
            evaluation = get_evaluation(root, args.evaluation_id, include_private=True)
            print(
                json.dumps(
                    {"created": created, "label": label, "evaluation": evaluation},
                    ensure_ascii=False,
                    indent=2,
                )
            )
        elif args.revision_command == "evaluations":
            print(
                json.dumps(
                    list_evaluations(root, include_private=args.include_private),
                    ensure_ascii=False,
                    indent=2,
                )
            )
    except ContractError as exc:
        return _contract_error(exc)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="warp-gauge")
    sub = parser.add_subparsers(dest="command", required=True)

    probe = sub.add_parser("probe", help="print the actual environment fingerprint")
    probe.add_argument("--json", action="store_true", help="print JSON instead of key lines")
    probe.set_defaults(func=command_probe)

    run = sub.add_parser("run", help="run the correctness gate and one timing session")
    run.add_argument("--recipe", required=True)
    run.add_argument("--data", default=str(DEFAULT_DATA))
    run.add_argument(
        "--build-artifact",
        default=None,
        help="measure only the candidate recorded by this BuildArtifact",
    )
    run.add_argument(
        "--no-gate",
        action="store_true",
        help="rejected: the correctness gate cannot be skipped",
    )
    run.set_defaults(func=command_run)

    candidate = sub.add_parser(
        "candidate", help="submit a CandidateCard or record a human gate decision"
    )
    candidate_sub = candidate.add_subparsers(
        dest="candidate_command", required=True
    )
    candidate_submit = candidate_sub.add_parser("submit")
    candidate_submit.add_argument("--file", required=True)
    candidate_submit.add_argument("--data", default=str(DEFAULT_DATA))
    candidate_submit.set_defaults(func=command_candidate)
    candidate_decide = candidate_sub.add_parser("decide")
    candidate_decide.add_argument("--candidate-id", required=True)
    candidate_decide.add_argument(
        "--decision", choices=["pending", "approved", "rejected"], required=True
    )
    candidate_decide.add_argument("--reason", default=None)
    candidate_decide.add_argument("--by", required=True)
    candidate_decide.add_argument("--data", default=str(DEFAULT_DATA))
    candidate_decide.set_defaults(func=command_candidate)

    build = sub.add_parser(
        "build", help="isolated build for an approved candidate"
    )
    build.add_argument("--candidate-id", required=True)
    build.add_argument("--data", default=str(DEFAULT_DATA))
    build.set_defaults(func=command_build)

    diagnose = sub.add_parser(
        "diagnose", help="record a timeline / profiling diagnostic run"
    )
    diagnose.add_argument("--recipe", required=True)
    diagnose.add_argument("--data", default=str(DEFAULT_DATA))
    diagnose.add_argument("--parent-run", required=True)
    diagnose.add_argument(
        "--tool",
        choices=["cuda_events", "nsys", "ncu"],
        default="cuda_events",
    )
    diagnose.add_argument("--iterations", type=int, default=100)
    diagnose.add_argument("--warmup", type=int, default=25)
    diagnose.set_defaults(func=command_diagnose)

    serve = sub.add_parser("serve", help="serve the read-only API")
    serve.add_argument("--data", default=str(DEFAULT_DATA))
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8000)
    serve.set_defaults(func=command_serve)

    revision = sub.add_parser(
        "revision", help="save immutable revisions, preview or formally evaluate them"
    )
    revision_sub = revision.add_subparsers(dest="revision_command", required=True)
    revision_save = revision_sub.add_parser("save")
    revision_save.add_argument("--impl-id", required=True)
    revision_save.add_argument("--path", required=True)
    revision_save.add_argument("--file", required=True)
    revision_save.add_argument("--created-by", required=True)
    revision_save.add_argument("--parent-revision-id", default=None)
    revision_save.add_argument("--visibility", default=None)
    revision_save.add_argument("--data", default=str(DEFAULT_DATA))
    revision_save.set_defaults(func=command_revision)
    revision_list = revision_sub.add_parser("list")
    revision_list.add_argument("--component", default=None)
    revision_list.add_argument("--include-private", action="store_true")
    revision_list.add_argument("--data", default=str(DEFAULT_DATA))
    revision_list.set_defaults(func=command_revision)
    revision_preview = revision_sub.add_parser("preview")
    revision_preview.add_argument("--revision-id", required=True)
    revision_preview.add_argument("--recipe", required=True)
    revision_preview.add_argument("--requested-by", default="local-user")
    revision_preview.add_argument("--timeout", type=int, default=60)
    revision_preview.add_argument("--data", default=str(DEFAULT_DATA))
    revision_preview.set_defaults(func=command_revision)
    revision_evaluate = revision_sub.add_parser("evaluate")
    revision_evaluate.add_argument("--revision-id", required=True)
    revision_evaluate.add_argument("--recipe", required=True)
    revision_evaluate.add_argument("--approved-by", required=True)
    revision_evaluate.add_argument("--requested-by", default=None)
    revision_evaluate.add_argument("--reason", default=None)
    revision_evaluate.add_argument("--data", default=str(DEFAULT_DATA))
    revision_evaluate.set_defaults(func=command_revision)
    revision_label = revision_sub.add_parser("label")
    revision_label.add_argument("--evaluation-id", required=True)
    revision_label.add_argument(
        "--label",
        required=True,
        choices=[
            "positive_optimization",
            "negative_optimization",
            "no_optimization",
            "abandoned",
            "pending",
        ],
    )
    revision_label.add_argument("--labeler", required=True)
    revision_label.add_argument("--reason", required=True)
    revision_label.add_argument("--data", default=str(DEFAULT_DATA))
    revision_label.set_defaults(func=command_revision)
    revision_evaluations = revision_sub.add_parser("evaluations")
    revision_evaluations.add_argument("--include-private", action="store_true")
    revision_evaluations.add_argument("--data", default=str(DEFAULT_DATA))
    revision_evaluations.set_defaults(func=command_revision)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if getattr(args, "no_gate", False):
        print("--no-gate is not allowed: correctness precedes timing", file=sys.stderr)
        return 2
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
