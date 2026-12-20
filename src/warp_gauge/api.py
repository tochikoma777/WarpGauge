"""Read-only FastAPI surface over the append-only record store."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .charts import build_charts
from .components import COMPONENTS
from .diagnosis import DiagnosticStore
from .errors import ContractError
from .evaluations import (
    LabelStore,
    create_label,
    evaluate_revision,
    get_evaluation,
    list_evaluations,
)
from .previews import PreviewStore, run_preview
from .records import RecordStore
from .retrieval import BuildStore, CandidateStore, GateDecisionStore
from .revisions import RevisionStore
from .sources import (
    SourceNotFound,
    SourcePathError,
    list_sources as list_manifest_sources,
    read_source_file,
    resolve_source,
)
from .views import derive_latency_metric, validate_view_metric


MAX_BUILD_LOG_CHARS = 200_000


def _visibility(record: dict[str, Any]) -> str:
    return str(record.get("extensions", {}).get("visibility", "public"))


def _visible(record: dict[str, Any], include_private: bool) -> bool:
    return include_private or _visibility(record) not in {"private", "closed"}


def _summary(record: dict[str, Any]) -> dict[str, Any]:
    return {
        "run_id": record["run_id"],
        "record_hash": record["record_hash"],
        "impl_id": record["impl_id"],
        "adapter_version": record["adapter_version"],
        "run_class": record["run_class"],
        "status": record["status"],
        "started_at": record["started_at"],
        "dtype": record.get("extensions", {}).get("dtype"),
        "shape_id": record.get("extensions", {}).get("shape_id"),
        "component": record.get("extensions", {}).get("component"),
        "tool": record.get("extensions", {}).get("tool"),
        "parent_run_id": record.get("extensions", {}).get("parent_run_id"),
        "error_summary": record.get("error_summary"),
        "visibility": _visibility(record),
        "source_commit": record.get("lineage", {}).get("source_commit"),
        "build_artifact_id": record.get("lineage", {}).get("build_artifact_id"),
        "env_fingerprint_id": record.get("env_fingerprint_id"),
        "code_version": record.get("code_version"),
    }


def create_app(data_dir: Path | str) -> FastAPI:
    root = Path(data_dir)
    store = RecordStore(root)
    diagnostics = DiagnosticStore(root)
    candidates = CandidateStore(root)
    gate_decisions = GateDecisionStore(root)
    builds = BuildStore(root)
    revisions = RevisionStore(root)
    previews = PreviewStore(root)
    labels = LabelStore(root)
    manifests_path = root / "manifests.jsonl"

    app = FastAPI(title="WarpGauge", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )

    def contract_http(exc: ContractError) -> None:
        status = {
            "not_found": 404,
            "id_conflict": 409,
            "invalid_state": 409,
        }.get(exc.code, 400)
        raise HTTPException(
            status_code=status,
            detail={"code": exc.code, "field": exc.field, "message": exc.message},
        )

    def manifests() -> list[dict[str, Any]]:
        if not manifests_path.exists():
            return []
        items: list[dict[str, Any]] = []
        for line in manifests_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                items.append(json.loads(line))
        return items

    def environment_payload() -> dict[str, Any] | None:
        path = root / "environment.json"
        if not path.exists():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    def diagnosis_entry(report: dict[str, Any], include_private: bool) -> dict[str, Any] | None:
        record = store.get(report["run_id"])
        if record is None or not _visible(record, include_private):
            return None
        return {
            **report,
            "impl_id": record["impl_id"],
            "adapter_version": record["adapter_version"],
            "run_class": record["run_class"],
            "run_status": record["status"],
            "visibility": _visibility(record),
            "started_at": record["started_at"],
            "record_hash": record["record_hash"],
            "parent_run_id": record.get("extensions", {}).get("parent_run_id"),
        }

    def diagnosis_entries(
        include_private: bool,
        *,
        run_id: str | None = None,
        impl_id: str | None = None,
        rule_id: str | None = None,
    ) -> list[dict[str, Any]]:
        entries: list[dict[str, Any]] = []
        for report in diagnostics.all():
            entry = diagnosis_entry(report, include_private)
            if entry is None:
                continue
            if run_id is not None and entry["run_id"] != run_id:
                continue
            if impl_id is not None and entry["impl_id"] != impl_id:
                continue
            if rule_id is not None and not any(
                hit["rule_id"] == rule_id for hit in entry["rule_hits"]
            ):
                continue
            entries.append(entry)
        return entries

    def candidate_entry(card: dict[str, Any]) -> dict[str, Any]:
        latest = gate_decisions.latest(card["candidate_id"])
        return {
            **card,
            "gate_status": latest["decision"] if latest else "pending",
            "gate_reason": latest["reason"] if latest else None,
            "gate_decided_at": latest["decided_at"] if latest else None,
            "gate_decided_by": latest["decided_by"] if latest else None,
        }

    def candidate_visible(card: dict[str, Any], include_private: bool) -> bool:
        return include_private or card.get("visibility", "public") not in {
            "private",
            "closed",
        }

    def build_entry(build: dict[str, Any]) -> dict[str, Any]:
        card = candidates.get(build["candidate_id"])
        visibility = card.get("visibility", "public") if card else "closed"
        revision_id = None
        if card and isinstance(card.get("extensions"), dict):
            revision_id = card["extensions"].get("revision_id")
        return {
            **build,
            "visibility": visibility,
            "candidate_gate_status": gate_decisions.status(build["candidate_id"]),
            **({"revision_id": revision_id} if revision_id else {}),
        }

    def build_visible(build: dict[str, Any], include_private: bool) -> bool:
        return include_private or build_entry(build)["visibility"] not in {
            "private",
            "closed",
        }

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/environment")
    def environment() -> dict[str, Any]:
        payload = environment_payload()
        if payload is None:
            raise HTTPException(status_code=404, detail="environment not recorded")
        return payload

    @app.get("/runs")
    def list_runs(include_private: bool = Query(False)) -> dict[str, Any]:
        records = [r for r in store.all() if _visible(r, include_private)]
        return {"count": len(records), "runs": [_summary(r) for r in records]}

    @app.get("/runs/{run_id}")
    def get_run(run_id: str, include_private: bool = Query(False)) -> dict[str, Any]:
        record = store.get(run_id)
        if record is None or not _visible(record, include_private):
            raise HTTPException(status_code=404, detail="run not found")
        return record

    @app.get("/views")
    def list_views(include_private: bool = Query(False)) -> dict[str, Any]:
        records = [r for r in store.all() if _visible(r, include_private)]
        groups: dict[tuple[str, str, str], list[dict[str, Any]]] = {}
        for record in records:
            if record["run_class"] != "timing":
                continue
            extensions = record.get("extensions", {})
            component = extensions.get("component", "attention")
            dtype = extensions.get("dtype") or "unknown"
            groups.setdefault((component, record["impl_id"], dtype), []).append(record)
        views = []
        for (component, impl_id, dtype), group in groups.items():
            view = derive_latency_metric(
                group,
                impl_id=impl_id,
                component=component,
                dtype=dtype,
                bootstrap_samples=2000,
            )
            view["extensions"]["component"] = component
            validate_view_metric(view)
            views.append(view)
        return {"count": len(views), "views": views}

    @app.get("/charts")
    def list_charts(
        include_private: bool = Query(False),
        component: str = Query("attention"),
        dtype: str | None = Query(None),
    ) -> dict[str, Any]:
        if component not in COMPONENTS:
            raise HTTPException(status_code=404, detail="component not found")
        records = [r for r in store.all() if _visible(r, include_private)]
        charts = build_charts(
            records,
            environment_payload(),
            include_private=include_private,
            component=component,
            dtype=dtype or None,
        )
        return {"count": len(charts), "charts": charts}

    @app.get("/charts/{chart_id}")
    def get_chart(
        chart_id: str,
        include_private: bool = Query(False),
        dtype: str | None = Query(None),
    ) -> dict[str, Any]:
        records = [r for r in store.all() if _visible(r, include_private)]
        dtypes = sorted(
            {
                str(record.get("extensions", {}).get("dtype") or "unknown")
                for record in records
                if record.get("run_class") == "timing"
            }
        )
        candidates = [dtype] if dtype else [None, *dtypes]
        for component in COMPONENTS:
            for selected_dtype in candidates:
                for chart in build_charts(
                    records,
                    environment_payload(),
                    include_private=include_private,
                    component=component,
                    dtype=selected_dtype,
                ):
                    if chart["chart_id"] == chart_id:
                        return chart
        raise HTTPException(status_code=404, detail="chart not found")

    @app.get("/diagnosis")
    def list_diagnosis(
        include_private: bool = Query(False),
        run_id: str | None = Query(None),
        impl_id: str | None = Query(None),
        rule_id: str | None = Query(None),
    ) -> dict[str, Any]:
        entries = diagnosis_entries(
            include_private, run_id=run_id, impl_id=impl_id, rule_id=rule_id
        )
        return {"count": len(entries), "diagnoses": entries}

    @app.get("/diagnosis/{diag_id}")
    def get_diagnosis(
        diag_id: str, include_private: bool = Query(False)
    ) -> dict[str, Any]:
        report = diagnostics.get(diag_id)
        if report is None:
            raise HTTPException(status_code=404, detail="diagnosis not found")
        entry = diagnosis_entry(report, include_private)
        if entry is None:
            raise HTTPException(status_code=404, detail="diagnosis not found")
        return entry

    @app.get("/coverage")
    def coverage(include_private: bool = Query(False)) -> dict[str, Any]:
        records = [
            record
            for record in store.all()
            if _visible(record, include_private)
            and record.get("run_class") == "timing"
        ]
        components: list[dict[str, Any]] = []
        for name in sorted(COMPONENTS):
            component_records = [
                record
                for record in records
                if record.get("extensions", {}).get("component", "attention")
                == name
            ]
            impls: dict[str, dict[str, Any]] = {}
            for record in component_records:
                impl_id = record["impl_id"]
                entry = impls.setdefault(
                    impl_id,
                    {
                        "impl_id": impl_id,
                        "adapter_version": record.get("adapter_version"),
                        "visibility": _visibility(record),
                        "succeeded": 0,
                        "failed": 0,
                        "dtypes": set(),
                        "shapes": set(),
                    },
                )
                entry["adapter_version"] = record.get("adapter_version") or entry[
                    "adapter_version"
                ]
                if _visibility(record) in {"private", "closed"}:
                    entry["visibility"] = _visibility(record)
                if record.get("status") == "succeeded":
                    entry["succeeded"] += 1
                else:
                    entry["failed"] += 1
                dtype = record.get("extensions", {}).get("dtype")
                if isinstance(dtype, str):
                    entry["dtypes"].add(dtype)
                shape = record.get("extensions", {}).get("shape_id")
                if isinstance(shape, str):
                    entry["shapes"].add(shape)
            impl_items = []
            for impl_id in sorted(impls):
                entry = impls[impl_id]
                succeeded = entry["succeeded"]
                failed = entry["failed"]
                impl_items.append(
                    {
                        "impl_id": impl_id,
                        "adapter_version": entry["adapter_version"],
                        "visibility": entry["visibility"],
                        "succeeded": succeeded,
                        "failed": failed,
                        "status": (
                            "covered"
                            if succeeded > 0
                            else "failed_only"
                            if failed > 0
                            else "not_run"
                        ),
                        "dtypes": sorted(entry["dtypes"]),
                        "shapes": sorted(entry["shapes"]),
                    }
                )
            succeeded_total = sum(item["succeeded"] for item in impl_items)
            failed_total = sum(item["failed"] for item in impl_items)
            components.append(
                {
                    "component": name,
                    "covered": succeeded_total > 0,
                    "impl_count": len(impl_items),
                    "run_count": succeeded_total + failed_total,
                    "succeeded": succeeded_total,
                    "failed": failed_total,
                    "impls": impl_items,
                }
            )
        return {
            "component_count": len(components),
            "covered_count": sum(1 for item in components if item["covered"]),
            "impl_count": sum(item["impl_count"] for item in components),
            "components": components,
        }

    @app.get("/candidates")
    def list_candidates(include_private: bool = Query(False)) -> dict[str, Any]:
        items = [
            candidate_entry(card)
            for card in candidates.all()
            if candidate_visible(card, include_private)
        ]
        return {"count": len(items), "candidates": items}

    @app.get("/candidates/{candidate_id}")
    def get_candidate(
        candidate_id: str, include_private: bool = Query(False)
    ) -> dict[str, Any]:
        card = candidates.get(candidate_id)
        if card is None or not candidate_visible(card, include_private):
            raise HTTPException(status_code=404, detail="candidate not found")
        return candidate_entry(card)

    @app.get("/builds")
    def list_builds(include_private: bool = Query(False)) -> dict[str, Any]:
        items = [
            build_entry(build)
            for build in builds.all()
            if build_visible(build, include_private)
        ]
        return {"count": len(items), "builds": items}

    @app.get("/builds/{build_artifact_id}")
    def get_build(
        build_artifact_id: str, include_private: bool = Query(False)
    ) -> dict[str, Any]:
        build = builds.get(build_artifact_id)
        if build is None or not build_visible(build, include_private):
            raise HTTPException(status_code=404, detail="build not found")
        return build_entry(build)

    @app.get("/builds/{build_artifact_id}/log")
    def get_build_log(
        build_artifact_id: str, include_private: bool = Query(False)
    ) -> dict[str, Any]:
        build = builds.get(build_artifact_id)
        if build is None or not build_visible(build, include_private):
            raise HTTPException(status_code=404, detail="build not found")
        visibility = build_entry(build)["visibility"]
        record_id = build["build_artifact_id"]
        builds_root = (root / "builds").resolve()
        log_path = (builds_root / record_id / "build.log").resolve()
        if builds_root not in log_path.parents or not log_path.is_file():
            return {
                "build_artifact_id": record_id,
                "filename": "build.log",
                "available": False,
                "reason": "build.log not recorded",
                "content": None,
                "size_bytes": 0,
                "truncated": False,
                "visibility": visibility,
            }
        raw = log_path.read_bytes()
        text = raw.decode("utf-8", errors="replace")
        truncated = len(text) > MAX_BUILD_LOG_CHARS
        return {
            "build_artifact_id": record_id,
            "filename": "build.log",
            "available": True,
            "reason": None,
            "content": text[:MAX_BUILD_LOG_CHARS],
            "size_bytes": len(raw),
            "truncated": truncated,
            "visibility": visibility,
        }

    @app.get("/manifests")
    def list_manifests(include_private: bool = Query(False)) -> dict[str, Any]:
        items = [
            item
            for item in manifests()
            if include_private
            or item["manifest"].get("visibility") not in {"private", "closed"}
        ]
        return {"count": len(items), "manifests": items}

    @app.get("/manifests/{impl_id}")
    def get_manifest(impl_id: str, include_private: bool = Query(False)) -> dict[str, Any]:
        for item in manifests():
            if item["impl_id"] != impl_id:
                continue
            if not include_private and item["manifest"].get("visibility") in {
                "private",
                "closed",
            }:
                break
            return item
        raise HTTPException(status_code=404, detail="manifest not found")

    def visible_manifest_item(impl_id: str, include_private: bool) -> dict[str, Any]:
        for item in manifests():
            if item["impl_id"] != impl_id:
                continue
            if not include_private and item["manifest"].get("visibility") in {
                "private",
                "closed",
            }:
                break
            return item
        raise HTTPException(status_code=404, detail="source not found")

    @app.get("/sources")
    def list_sources(
        include_private: bool = Query(False),
        component: str | None = Query(None),
    ) -> dict[str, Any]:
        if component is not None and component not in COMPONENTS:
            raise HTTPException(status_code=404, detail="component not found")
        items = list_manifest_sources(
            root,
            manifests(),
            component=component,
            include_private=include_private,
        )
        return {"component": component, "count": len(items), "sources": items}

    @app.get("/sources/{impl_id}")
    def get_source(
        impl_id: str, include_private: bool = Query(False)
    ) -> dict[str, Any]:
        item = visible_manifest_item(impl_id, include_private)
        return resolve_source(root, item).entry()

    @app.get("/sources/{impl_id}/file")
    def get_source_file(
        impl_id: str,
        path: str = Query(...),
        include_private: bool = Query(False),
    ) -> dict[str, Any]:
        item = visible_manifest_item(impl_id, include_private)
        try:
            return read_source_file(root, item, path)
        except SourcePathError:
            raise HTTPException(status_code=400, detail="invalid source path") from None
        except SourceNotFound:
            raise HTTPException(status_code=404, detail="source file not found") from None

    def visible_revision(revision_id: str, include_private: bool) -> dict[str, Any]:
        record = revisions.get(revision_id)
        if record is None or not RevisionStore.visible(record, include_private):
            raise HTTPException(status_code=404, detail="revision not found")
        return record

    @app.get("/revisions")
    def list_revisions(
        include_private: bool = Query(False),
        component: str | None = Query(None),
    ) -> dict[str, Any]:
        if component is not None and component not in COMPONENTS:
            raise HTTPException(status_code=404, detail="component not found")
        items = revisions.list_entries(
            component=component, include_private=include_private
        )
        return {"count": len(items), "revisions": items}

    @app.get("/revisions/{revision_id}")
    def get_revision(
        revision_id: str, include_private: bool = Query(False)
    ) -> dict[str, Any]:
        record = visible_revision(revision_id, include_private)
        return revisions.entry(record, detail=True)

    @app.post("/revisions")
    def create_revision(payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
        try:
            record, created = revisions.create(payload)
        except ContractError as exc:
            contract_http(exc)
        return {
            "created": created,
            "revision": revisions.entry(record, detail=True),
        }

    @app.get("/revisions/{revision_id}/diff")
    def get_revision_diff(
        revision_id: str, include_private: bool = Query(False)
    ) -> dict[str, Any]:
        record = visible_revision(revision_id, include_private)
        return {
            "revision_id": revision_id,
            "changes": revisions.diff(record),
        }

    @app.get("/previews")
    def list_previews(
        include_private: bool = Query(False),
        revision_id: str | None = Query(None),
    ) -> dict[str, Any]:
        visibility_by_revision = {
            item["revision_id"]: item.get("visibility", "private")
            for item in revisions.all()
        }
        items = previews.list_entries(
            revision_id=revision_id,
            include_private=include_private,
            visibility_by_revision=visibility_by_revision,
        )
        return {"count": len(items), "previews": items}

    @app.get("/previews/{preview_id}")
    def get_preview(
        preview_id: str, include_private: bool = Query(False)
    ) -> dict[str, Any]:
        record = previews.get(preview_id)
        if record is None:
            raise HTTPException(status_code=404, detail="preview not found")
        record_visibility = record.get("visibility", "private")
        if not include_private and record_visibility in {"private", "closed"}:
            raise HTTPException(status_code=404, detail="preview not found")
        return record

    @app.post("/revisions/{revision_id}/preview")
    def create_preview(
        revision_id: str,
        payload: dict[str, Any] = Body(...),
        include_private: bool = Query(False),
    ) -> dict[str, Any]:
        record = visible_revision(revision_id, include_private)
        try:
            return run_preview(
                root,
                record,
                payload.get("recipe"),
                requested_by=payload.get("requested_by") or "local-user",
                timeout_seconds=payload.get("timeout_seconds", 180),
            )
        except ContractError as exc:
            contract_http(exc)

    @app.get("/evaluations")
    def list_evaluation_entries(
        include_private: bool = Query(False),
        revision_id: str | None = Query(None),
    ) -> dict[str, Any]:
        items = list_evaluations(
            root, revision_id=revision_id, include_private=include_private
        )
        return {"count": len(items), "evaluations": items}

    @app.get("/evaluations/{evaluation_id}")
    def get_evaluation_entry(
        evaluation_id: str, include_private: bool = Query(False)
    ) -> dict[str, Any]:
        entry = get_evaluation(root, evaluation_id, include_private=include_private)
        if entry is None:
            raise HTTPException(status_code=404, detail="evaluation not found")
        return entry

    @app.post("/revisions/{revision_id}/evaluations")
    def create_evaluation(
        revision_id: str,
        payload: dict[str, Any] = Body(...),
        include_private: bool = Query(False),
    ) -> dict[str, Any]:
        record = visible_revision(revision_id, include_private)
        try:
            return evaluate_revision(
                root,
                record["revision_id"],
                payload.get("recipe"),
                approved_by=payload.get("approved_by"),
                requested_by=payload.get("requested_by"),
                reason=payload.get("reason"),
            )
        except ContractError as exc:
            contract_http(exc)

    @app.get("/evaluations/{evaluation_id}/labels")
    def list_evaluation_labels(
        evaluation_id: str, include_private: bool = Query(False)
    ) -> dict[str, Any]:
        entry = get_evaluation(root, evaluation_id, include_private=include_private)
        if entry is None:
            raise HTTPException(status_code=404, detail="evaluation not found")
        return {
            "evaluation_id": evaluation_id,
            "label_status": entry.get("label_status"),
            "label_display": entry.get("label_display"),
            "latest_label": entry.get("latest_label"),
            "labels": entry.get("labels", []),
        }

    @app.post("/evaluations/{evaluation_id}/labels")
    def create_evaluation_label(
        evaluation_id: str,
        payload: dict[str, Any] = Body(...),
        include_private: bool = Query(False),
    ) -> dict[str, Any]:
        try:
            label, created = create_label(
                root,
                evaluation_id,
                label=payload.get("label"),
                labeler=payload.get("labeler"),
                reason=payload.get("reason"),
                include_private=include_private,
            )
        except ContractError as exc:
            contract_http(exc)
        return {"created": created, "label": label}

    return app
