"""Non-formal debug preview sandbox for source revisions.

Preview runs are always explicit, isolated and non-formal:

* the revision snapshot is copied into a fresh temporary sandbox directory;
* building and smoke execution happen in a subprocess with a clean environment
  and a hard timeout, using only the controlled local CUDA call convention;
* nothing is written to the formal data store (``records.jsonl``, ``runs/``,
  ``charts``, manifests, candidates, builds or gate decisions);
* results are appended to ``previews.jsonl`` with ``formal=false``,
  ``non_formal=true`` and ``not_recorded=true`` and are never consumed by
  ``/runs``, ``/views`` or ``/charts``.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from .canonical import content_id
from .components import COMPONENTS, get_component
from .distributions import DISTRIBUTIONS
from .errors import ContractError
from .records import now_rfc3339, uuid7
from .revisions import RevisionStore

PREVIEW_SCHEMA = "source_preview@1"
PREVIEW_COMPONENTS = {"attention", "gemm", "activation"}
DEFAULT_TIMEOUT_SECONDS = 180
MAX_TIMEOUT_SECONDS = 300
MAX_LOG_CHARS = 4000


def _fail(field: str, message: str, code: str = "validation_error") -> None:
    raise ContractError(code=code, field=field, message=message)


def validate_recipe(component: str, recipe: Any) -> dict[str, Any]:
    if not isinstance(recipe, dict):
        _fail("recipe", "expected object")
    required = {"component", "shape_id", "dtype", "seed", "distribution"}
    missing = required - set(recipe)
    if missing:
        _fail("recipe", f"missing field(s): {sorted(missing)}")
    if recipe["component"] not in COMPONENTS:
        _fail("recipe.component", "unsupported component")
    if recipe["component"] != component:
        _fail("recipe.component", "recipe component does not match the revision")
    shape_id = recipe["shape_id"]
    if not isinstance(shape_id, str) or not shape_id:
        _fail("recipe.shape_id", "expected non-empty string")
    spec = get_component(component)
    if not any(item.get("shape_id") == shape_id for item in spec.shapes):
        _fail("recipe.shape_id", f"unknown shape for {component}: {shape_id}")
    dtype = recipe["dtype"]
    if dtype not in {"fp32", "fp16", "bf16"}:
        _fail("recipe.dtype", "expected fp32 / fp16 / bf16")
    seed = recipe["seed"]
    if not isinstance(seed, int) or isinstance(seed, bool) or seed < 0:
        _fail("recipe.seed", "expected non-negative integer")
    distribution = recipe["distribution"]
    if distribution not in DISTRIBUTIONS:
        _fail("recipe.distribution", f"expected one of {DISTRIBUTIONS}")
    return {
        "component": component,
        "shape_id": shape_id,
        "dtype": dtype,
        "seed": seed,
        "distribution": distribution,
    }


def _sanitize(text: str, *paths: Path) -> str:
    cleaned = text
    for path in paths:
        if str(path):
            cleaned = cleaned.replace(str(path), "<sandbox>")
    if len(cleaned) > MAX_LOG_CHARS:
        cleaned = cleaned[:MAX_LOG_CHARS] + "\n…（日志已截断）"
    return cleaned


class PreviewStore:
    filename = "previews.jsonl"

    def __init__(self, root: Path | str) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / self.filename

    def all(self) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        items: list[dict[str, Any]] = []
        for line in self.path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line:
                items.append(json.loads(line))
        return items

    def get(self, preview_id: str) -> dict[str, Any] | None:
        for item in self.all():
            if item["preview_id"] == preview_id:
                return item
        return None

    def append(self, record: dict[str, Any]) -> dict[str, Any]:
        if self.get(record["preview_id"]) is not None:
            return self.get(record["preview_id"])  # type: ignore[return-value]
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, ensure_ascii=False, sort_keys=True))
            handle.write("\n")
        return record

    def list_entries(
        self,
        *,
        revision_id: str | None = None,
        include_private: bool = False,
        visibility_by_revision: dict[str, str],
    ) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        for record in self.all():
            visibility = visibility_by_revision.get(record["revision_id"], "private")
            if not include_private and visibility in {"private", "closed"}:
                continue
            if revision_id is not None and record["revision_id"] != revision_id:
                continue
            items.append(record)
        items.sort(key=lambda item: (item.get("created_at", ""), item["preview_id"]))
        return items


def _classify_build_failure(reason: str) -> str:
    lowered = reason.lower()
    if any(
        token in lowered
        for token in ("toolchain", "torch", "unavailable", "not installed", "no cuda")
    ):
        return "not_available"
    return "failed"


def _find_build_log(sandbox_root: Path, build: dict[str, Any]) -> str:
    build_id = build.get("build_artifact_id")
    if not isinstance(build_id, str):
        return ""
    path = sandbox_root / "builds" / build_id / "build.log"
    if path.is_file():
        return path.read_text(encoding="utf-8", errors="replace")
    return ""


def preview_worker(request_path: str) -> int:
    """Entry point executed inside the sandbox subprocess."""
    import contextlib
    import io

    from . import cli
    from .retrieval import RetrievalStore, build_candidate

    request = json.loads(Path(request_path).read_text(encoding="utf-8"))
    sandbox_root = Path(request["sandbox_root"])
    payload = request["candidate_payload"]
    recipe = request["recipe"]
    try:
        store = RetrievalStore(sandbox_root)
        card, _ = store.submit(payload)
        store.decide(
            card["candidate_id"],
            decision="approved",
            reason=None,
            decided_by="preview-sandbox",
        )
        build = build_candidate(sandbox_root, card["candidate_id"])
        if build.get("status") != "built":
            reason = str(build.get("reason") or "构建失败")
            status = _classify_build_failure(reason)
            result = {
                "status": status,
                "reason": reason,
                "log": _find_build_log(sandbox_root, build),
                "build_status": build.get("status"),
            }
            print(json.dumps(result, ensure_ascii=False))
            return 0
        recipe_path = sandbox_root / "preview-recipe.json"
        recipe_path.write_text(json.dumps(recipe, ensure_ascii=False), encoding="utf-8")
        stdout = io.StringIO()
        stderr = io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = cli.main(
                [
                    "run",
                    "--recipe",
                    str(recipe_path),
                    "--data",
                    str(sandbox_root),
                    "--build-artifact",
                    build["build_artifact_id"],
                ]
            )
        combined_log = (stdout.getvalue() + stderr.getvalue()).strip()
        if code != 0:
            result = {
                "status": "failed",
                "reason": stderr.getvalue().strip() or "预览试跑未通过",
                "log": combined_log,
                "build_status": build.get("status"),
            }
            print(json.dumps(result, ensure_ascii=False))
            return 0
        try:
            output = json.loads(stdout.getvalue())
            run_entry = output["runs"][0]
        except (json.JSONDecodeError, KeyError, IndexError, TypeError):
            result = {
                "status": "failed",
                "reason": "预览输出无法解析",
                "log": combined_log,
                "build_status": build.get("status"),
            }
            print(json.dumps(result, ensure_ascii=False))
            return 0
        result = {
            "status": "succeeded",
            "reason": None,
            "log": combined_log,
            "gate_status": output.get("gate"),
            "build_status": build.get("status"),
            "metrics": {
                "median_ms": run_entry.get("median_ms"),
                "p95_ms": run_entry.get("p95_ms"),
                "sample_count": run_entry.get("sample_count"),
                "round_count": run_entry.get("round_count"),
            },
        }
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except Exception as exc:  # pragma: no cover - defensive worker boundary
        result = {
            "status": "failed",
            "reason": f"预览沙箱异常：{type(exc).__name__}: {exc}",
            "log": "",
            "build_status": None,
        }
        print(json.dumps(result, ensure_ascii=False))
        return 0


def _sandbox_env() -> dict[str, str]:
    allowed = (
        "PATH",
        "HOME",
        "LANG",
        "LC_ALL",
        "LD_LIBRARY_PATH",
        "PYTHONPATH",
        "WARP_GAUGE_CUDA_HOME",
        "CUDA_HOME",
        "CUDA_PATH",
        "VIRTUAL_ENV",
        "CONDA_PREFIX",
    )
    env = {key: os.environ[key] for key in allowed if key in os.environ}
    src_root = str(Path(__file__).resolve().parents[1])
    existing = env.get("PYTHONPATH")
    env["PYTHONPATH"] = src_root if not existing else f"{src_root}{os.pathsep}{existing}"
    # Explicitly unset common proxy variables so the worker inherits no relay.
    for key in list(os.environ):
        if key.lower().endswith("_proxy") and key not in env:
            env.pop(key, None)
    return env


def _run_preview_worker(
    *, sandbox_dir: Path, sandbox_root: Path, request: dict[str, Any], timeout: int
) -> dict[str, Any]:
    request_path = sandbox_dir / "request.json"
    request_path.write_text(json.dumps(request, ensure_ascii=False), encoding="utf-8")
    command = [
        sys.executable,
        "-c",
        "import sys; from warp_gauge.previews import preview_worker; "
        "raise SystemExit(preview_worker(sys.argv[1]))",
        str(request_path),
    ]
    try:
        completed = subprocess.run(
            command,
            cwd=str(sandbox_dir),
            env=_sandbox_env(),
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        log = ""
        if exc.stdout:
            log += exc.stdout if isinstance(exc.stdout, str) else exc.stdout.decode("utf-8", "replace")
        if exc.stderr:
            log += exc.stderr if isinstance(exc.stderr, str) else exc.stderr.decode("utf-8", "replace")
        return {
            "status": "timeout",
            "reason": f"预览沙箱超时（{timeout} 秒）",
            "log": log,
            "build_status": None,
        }
    lines = [line for line in completed.stdout.splitlines() if line.strip()]
    if completed.returncode != 0 or not lines:
        return {
            "status": "failed",
            "reason": f"预览沙箱进程失败（退出码 {completed.returncode}）",
            "log": completed.stderr or completed.stdout,
            "build_status": None,
        }
    try:
        payload = json.loads(lines[-1])
    except json.JSONDecodeError:
        return {
            "status": "failed",
            "reason": "预览沙箱输出无法解析",
            "log": completed.stdout + completed.stderr,
            "build_status": None,
        }
    if completed.stderr:
        payload["log"] = (payload.get("log") or "") + "\n" + completed.stderr
    return payload


def run_preview(
    root: Path | str,
    revision: dict[str, Any],
    recipe: Any,
    *,
    requested_by: str = "local-user",
    timeout_seconds: int = DEFAULT_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    root_path = Path(root)
    if not isinstance(requested_by, str) or not requested_by.strip():
        _fail("requested_by", "expected non-empty string")
    if (
        not isinstance(timeout_seconds, int)
        or isinstance(timeout_seconds, bool)
        or timeout_seconds <= 0
        or timeout_seconds > MAX_TIMEOUT_SECONDS
    ):
        _fail(
            "timeout_seconds",
            f"expected integer in 1..{MAX_TIMEOUT_SECONDS}",
        )
    revision_id = revision["revision_id"]
    component = revision.get("component")
    normalized_recipe = validate_recipe(str(component), recipe)
    created_at = now_rfc3339()
    preview_id = uuid7()
    base = {
        "schema_version": PREVIEW_SCHEMA,
        "preview_id": preview_id,
        "revision_id": revision_id,
        "impl_id": revision.get("impl_id"),
        "baseline_impl_id": revision.get("baseline_impl_id"),
        "component": component,
        "visibility": revision.get("visibility", "private"),
        "recipe": normalized_recipe,
        "formal": False,
        "non_formal": True,
        "not_recorded": True,
        "recorded": False,
        "writes_formal_records": False,
        "created_at": created_at,
        "requested_by": requested_by,
        "sandbox": {
            "isolated_process": True,
            "temp_dir_removed": True,
            "timeout_seconds": timeout_seconds,
            "path_scope": "revision snapshot copy only",
            "network_calls": "none",
            "external_scripts": "none",
        },
        "status": "not_available",
        "reason": None,
        "gate_status": None,
        "build_status": None,
        "metrics": None,
        "log_excerpt": None,
    }
    if component not in PREVIEW_COMPONENTS:
        base["reason"] = (
            f"预览沙盒仅支持 activation / gemm / attention 的本地 CUDA 调用约定，"
            f"当前组件为 {component}"
        )
        return PreviewStore(root_path).append(base)

    store = RevisionStore(root_path)
    store_record = store.get(revision_id)
    if store_record is None:
        _fail("revision_id", "revision not found", "not_found")
    if store_record.get("visibility") != revision.get("visibility"):
        _fail("revision_id", "revision visibility changed")
    if store_record.get("component") not in PREVIEW_COMPONENTS:
        base["reason"] = "预览沙盒仅支持本地 CUDA activation / gemm / attention"
        return PreviewStore(root_path).append(base)

    sandbox_dir = Path(tempfile.mkdtemp(prefix="wg-preview-"))
    sandbox_source = sandbox_dir / "source"
    sandbox_root = sandbox_dir / "data"
    try:
        files = store.read_snapshot_files(revision_id)
        for path in sorted(files):
            target = sandbox_source.joinpath(*path.split("/"))
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(files[path])
        sandbox_root.mkdir(parents=True, exist_ok=True)
        candidate_payload = store.candidate_payload(
            revision_id, source_dir=sandbox_source
        )
        request = {
            "sandbox_root": str(sandbox_root),
            "candidate_payload": candidate_payload,
            "recipe": normalized_recipe,
        }
        result = _run_preview_worker(
            sandbox_dir=sandbox_dir,
            sandbox_root=sandbox_root,
            request=request,
            timeout=timeout_seconds,
        )
    finally:
        shutil.rmtree(sandbox_dir, ignore_errors=True)

    status = result.get("status")
    if status not in {"succeeded", "failed", "timeout", "not_available"}:
        status = "failed"
        result["reason"] = result.get("reason") or "预览状态无效"
    base.update(
        {
            "status": status,
            "reason": result.get("reason"),
            "gate_status": result.get("gate_status"),
            "build_status": result.get("build_status"),
            "metrics": result.get("metrics"),
            "log_excerpt": _sanitize(
                str(result.get("log") or ""), sandbox_dir, root_path
            ),
        }
    )
    return PreviewStore(root_path).append(base)


__all__ = [
    "PREVIEW_SCHEMA",
    "PreviewStore",
    "run_preview",
    "validate_recipe",
    "preview_worker",
    "content_id",
]
