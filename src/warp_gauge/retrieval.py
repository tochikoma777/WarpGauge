"""Stage-4 retrieval loop: candidate cards, human gate and isolated build.

The store keeps three append-only JSONL files under the data root:

- ``candidates.jsonl``: CandidateCard @1 records
- ``gate_decisions.jsonl``: GateDecision @1 records (latest decision wins)
- ``builds.jsonl``: BuildArtifact @1 records

Nothing here writes a performance truth. Build evidence only feeds a manifest
that must still pass the correctness gate and a real timing run.
"""

from __future__ import annotations

import gzip
import importlib
import importlib.metadata
import importlib.util
import io
import json
import platform
import re
import subprocess
import tarfile
import tempfile
import urllib.request
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import quote

from .auxiliary import (
    normalize_candidate_card,
    normalize_gate_decision,
    validate_build_artifact,
    validate_candidate_card,
    validate_gate_decision,
)
from .canonical import canonical_json, content_id, sha256_hex
from .errors import ContractError
from .manifest import implementation_id, normalize_manifest
from .records import ArtifactStore, now_rfc3339

try:
    import torch
except Exception:  # pragma: no cover - CI installs no torch
    torch = None
try:
    import triton
except Exception:  # pragma: no cover - CI installs no torch
    triton = None


def _fail(field: str, message: str, code: str = "validation_error") -> None:
    raise ContractError(code=code, field=field, message=message)


def load_candidate_file(path: Path | str) -> dict[str, Any]:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def seal_candidate(payload: dict[str, Any]) -> dict[str, Any]:
    """Fill ``candidate_id`` from canonical content, then validate."""
    normalized = normalize_candidate_card({**payload, "candidate_id": "0" * 64})
    normalized["candidate_id"] = content_id(
        {key: value for key, value in normalized.items() if key != "candidate_id"}
    )
    return validate_candidate_card(normalized)


def seal_gate_decision(
    *,
    candidate_id: str,
    decision: str,
    reason: str | None,
    decided_at: str,
    decided_by: str,
) -> dict[str, Any]:
    payload = {
        "decision_id": "0" * 64,
        "candidate_id": candidate_id,
        "decision": decision,
        "reason": reason,
        "decided_at": decided_at,
        "decided_by": decided_by,
    }
    normalized = normalize_gate_decision(payload)
    normalized["decision_id"] = content_id(
        {key: value for key, value in normalized.items() if key != "decision_id"}
    )
    return validate_gate_decision(normalized)


class _JsonlStore:
    filename = ""

    def __init__(self, root: Path | str) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / self.filename

    def _load(self) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        items: list[dict[str, Any]] = []
        with self.path.open("r", encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if line:
                    items.append(json.loads(line))
        return items

    def all(self) -> list[dict[str, Any]]:
        return self._load()

    def _append(self, item: dict[str, Any]) -> bool:
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(canonical_json(item))
            handle.write("\n")
        return True


class CandidateStore(_JsonlStore):
    filename = "candidates.jsonl"

    def append(self, payload: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        card = validate_candidate_card(payload)
        for existing in self._load():
            if existing["candidate_id"] == card["candidate_id"]:
                return existing, False
        self._append(card)
        return card, True

    def get(self, candidate_id: str) -> dict[str, Any] | None:
        for card in self._load():
            if card["candidate_id"] == candidate_id:
                return card
        return None


class GateDecisionStore(_JsonlStore):
    filename = "gate_decisions.jsonl"

    def append(self, payload: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        decision = validate_gate_decision(payload)
        for existing in self._load():
            if existing["decision_id"] == decision["decision_id"]:
                return existing, False
        self._append(decision)
        return decision, True

    def for_candidate(self, candidate_id: str) -> list[dict[str, Any]]:
        return [
            decision
            for decision in self._load()
            if decision["candidate_id"] == candidate_id
        ]

    def latest(self, candidate_id: str) -> dict[str, Any] | None:
        decisions = self.for_candidate(candidate_id)
        return decisions[-1] if decisions else None

    def status(self, candidate_id: str) -> str:
        decision = self.latest(candidate_id)
        return decision["decision"] if decision else "pending"


class BuildStore(_JsonlStore):
    filename = "builds.jsonl"

    def append(self, payload: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        build = validate_build_artifact(payload)
        for existing in self._load():
            if existing["build_artifact_id"] == build["build_artifact_id"]:
                return existing, False
        self._append(build)
        return build, True

    def get(self, build_artifact_id: str) -> dict[str, Any] | None:
        for build in self._load():
            if build["build_artifact_id"] == build_artifact_id:
                return build
        return None


class RetrievalStore:
    def __init__(self, root: Path | str) -> None:
        self.root = Path(root)
        self.candidates = CandidateStore(self.root)
        self.decisions = GateDecisionStore(self.root)
        self.builds = BuildStore(self.root)

    def submit(self, payload: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        if not payload.get("candidate_id"):
            payload = seal_candidate(payload)
        return self.candidates.append(payload)

    def decide(
        self,
        candidate_id: str,
        *,
        decision: str,
        reason: str | None,
        decided_by: str,
    ) -> tuple[dict[str, Any], bool]:
        if self.candidates.get(candidate_id) is None:
            _fail("candidate_id", "unknown candidate", code="not_found")
        record = seal_gate_decision(
            candidate_id=candidate_id,
            decision=decision,
            reason=reason,
            decided_at=now_rfc3339(),
            decided_by=decided_by,
        )
        return self.decisions.append(record)


def _git(root: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args], cwd=root, capture_output=True, text=True, check=False
    )


def _adapter_manifest(adapter_version: str) -> dict[str, Any] | None:
    from .adapters import ADAPTERS

    for adapter in ADAPTERS:
        if adapter["adapter_version"] == adapter_version:
            return adapter["manifest"]
    return None


def _license_payload(spdx_id: str, text_ref: str | None) -> dict[str, Any]:
    permissive = {"Apache-2.0", "BSD-3-Clause", "MIT"}
    verdict = "allowed" if spdx_id in permissive else "unverified"
    return {
        "spdx_id": spdx_id,
        "text_ref": text_ref,
        "redistribution": verdict,
        "result_publication": verdict,
    }


def _builder_descriptor(candidate_id: str, source_commit: str) -> dict[str, Any]:
    return {
        "build_mode": "source",
        "candidate_id": candidate_id,
        "python": platform.python_version(),
        "source_commit": source_commit,
        "torch": getattr(torch, "__version__", None),
        "triton": getattr(triton, "__version__", None),
    }


def _manifest_for_candidate(
    candidate: dict[str, Any],
    *,
    base: dict[str, Any],
    build_artifact_id: str | None,
    builder_digest: str,
) -> dict[str, Any]:
    manifest = dict(base)
    extensions = dict(manifest.get("extensions", {}))
    extensions.update(
        {
            "candidate_id": candidate["candidate_id"],
            "builder_digest": builder_digest,
        }
    )
    manifest.update(
        {
            "visibility": candidate["visibility"],
            "license": _license_payload(
                candidate["license"], extensions.get("license_text_ref")
            ),
            "source_url": candidate["source_url"],
            "source_commit": candidate["fixed_commit"],
            "build_artifact_id": build_artifact_id,
            "extensions": extensions,
        }
    )
    return normalize_manifest(manifest)


def _snapshot(root: Path, commit: str) -> tuple[bytes | None, str]:
    result = subprocess.run(
        ["git", "archive", "--format=tar.gz", commit, "src/warp_gauge"],
        cwd=root,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        message = result.stderr.decode("utf-8", "replace").strip()
        return None, message or "git archive failed"
    return result.stdout, ""


_BUILD_VERIFIERS = {
    "triton_attention_fwd@1": ("triton_attention.py", "triton_attention", "attention"),
    "triton_gemm@1": ("triton_gemm.py", "triton_gemm", "gemm"),
    "cublas_torch_mm@1": ("cublas_gemm.py", "cublas_gemm", "gemm"),
    "triton_silu@1": ("triton_silu.py", "triton_silu", "activation"),
    "triton_rmsnorm@1": ("triton_rmsnorm.py", "triton_rmsnorm", "norm"),
    "triton_rope@1": ("triton_rope.py", "triton_rope", "rope"),
    "triton_fused_gemm@1": (
        "triton_fused_gemm.py",
        "triton_fused_gemm",
        "fused_gemm",
    ),
    "triton_sampling@1": ("triton_sampling.py", "triton_sampling", "sampling"),
    "triton_sampling_v2@1": (
        "triton_sampling_v2.py",
        "triton_sampling_v2",
        "sampling_v2",
    ),
    "triton_kv_cache@1": ("triton_kv_cache.py", "triton_kv_cache", "kv_cache"),
    "triton_quant_gemm@1": (
        "triton_quant_gemm.py",
        "triton_quant_gemm",
        "quantization",
    ),
    "triton_moe@1": ("triton_moe.py", "triton_moe", "moe"),
}


def _verify_snapshot(snapshot: bytes, adapter_version: str | None) -> tuple[bool, str]:
    if torch is None:
        return False, "torch is not installed; isolated build cannot be verified"
    if not torch.cuda.is_available():
        return False, "CUDA is not available; isolated build cannot be verified"
    verifier = _BUILD_VERIFIERS.get(adapter_version or "")
    if verifier is None:
        return False, f"no build verifier for adapter_version: {adapter_version}"
    module_name, function_name, kind = verifier
    with tempfile.TemporaryDirectory(prefix="warp-gauge-build-") as tmp:
        with tarfile.open(fileobj=io.BytesIO(snapshot), mode="r:gz") as archive:
            for member in archive.getmembers():
                path = PurePosixPath(member.name)
                if path.is_absolute() or ".." in path.parts:
                    return False, f"unsafe archive member: {member.name}"
            archive.extractall(tmp)
        module_path = Path(tmp) / "src" / "warp_gauge" / "adapters" / module_name
        if not module_path.exists():
            return False, f"snapshot does not contain adapters/{module_name}"
        try:
            spec = importlib.util.spec_from_file_location(
                f"warp_gauge_built_{function_name}", module_path
            )
            if spec is None or spec.loader is None:
                return False, "could not load the snapshot module"
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            function = getattr(module, function_name)
            if kind == "attention":
                q = torch.randn(1, 1, 4, 64, device="cuda", dtype=torch.float16)
                out = function(q, q, q, causal=False)
                expected = q.shape
            elif kind == "activation":
                x = torch.randn(64, device="cuda", dtype=torch.float16)
                out = function(x)
                expected = (64,)
            elif kind == "norm":
                x = torch.randn(2, 4, 64, device="cuda", dtype=torch.float16)
                w = torch.randn(64, device="cuda", dtype=torch.float16)
                out = function(x, w)
                expected = x.shape
            elif kind == "rope":
                x = torch.randn(1, 2, 8, 64, device="cuda", dtype=torch.float16)
                out = function(x)
                expected = x.shape
            elif kind == "fused_gemm":
                a = torch.randn(32, 32, device="cuda", dtype=torch.float16)
                b = torch.randn(32, 32, device="cuda", dtype=torch.float16)
                bias = torch.randn(32, device="cuda", dtype=torch.float16)
                out = function(a, b, bias)
                expected = (32, 32)
            elif kind == "sampling":
                logits = torch.randn(2, 64, device="cuda", dtype=torch.float16)
                out = function(
                    logits, temperature=1.0, top_k=4, top_p=0.9
                )
                expected = (2, 64)
            elif kind == "sampling_v2":
                logits = torch.randn(2, 64, device="cuda", dtype=torch.float16)
                uniforms = torch.tensor(
                    [0.25, 0.75], device="cuda", dtype=torch.float16
                )
                out = function(
                    logits, uniforms, temperature=1.0, top_k=4, top_p=0.9
                )
                expected = (2, 64)
            elif kind == "kv_cache":
                cache_k = torch.randn(
                    1, 1, 4, 64, device="cuda", dtype=torch.float16
                )
                cache_v = torch.randn(
                    1, 1, 4, 64, device="cuda", dtype=torch.float16
                )
                k_new = torch.randn(
                    1, 1, 1, 64, device="cuda", dtype=torch.float16
                )
                v_new = torch.randn(
                    1, 1, 1, 64, device="cuda", dtype=torch.float16
                )
                out = function(
                    cache_k, cache_v, k_new, v_new, offset=0
                )
                expected = cache_k.shape
            elif kind == "quantization":
                a = torch.randn(32, 32, device="cuda", dtype=torch.float16)
                b = torch.randn(32, 32, device="cuda", dtype=torch.float16)
                out = function(a, b)
                expected = (32, 32)
            elif kind == "moe":
                x = torch.randn(2, 16, device="cuda", dtype=torch.float16)
                router = torch.randn(16, 4, device="cuda", dtype=torch.float16)
                experts = torch.randn(
                    4, 16, 16, device="cuda", dtype=torch.float16
                )
                out = function(x, router, experts, k=2)
                expected = (2, 16)
            else:
                a = torch.randn(32, 32, device="cuda", dtype=torch.float16)
                b = torch.randn(32, 32, device="cuda", dtype=torch.float16)
                out = function(a, b)
                expected = (32, 32)
            torch.cuda.synchronize()
            outputs = out if isinstance(out, tuple) else (out,)
            if any(item.shape != expected for item in outputs):
                shapes = [tuple(item.shape) for item in outputs]
                return False, f"unexpected output shape: {shapes}"
            if not all(bool(torch.isfinite(item).all()) for item in outputs):
                return False, "built kernel produced non-finite output"
        except Exception as exc:  # noqa: BLE001 - the message is the build evidence
            return False, f"{type(exc).__name__}: {exc}"
    return True, "kernel compiled and produced finite output"


def _build_record(
    *,
    candidate_id: str,
    impl_id: str,
    source_commit: str | None,
    builder_digest: str,
    status: str,
    build_mode: str,
    artifact_hash: str | None,
    reason: str | None,
    extensions: dict[str, Any] | None = None,
) -> dict[str, Any]:
    record = {
        "build_artifact_id": "0" * 64,
        "candidate_id": candidate_id,
        "impl_id": impl_id,
        "source_commit": source_commit,
        "builder_digest": builder_digest,
        "created_at": now_rfc3339(),
        "status": status,
        "build_mode": build_mode,
        "artifact_hash": artifact_hash,
        "reason": reason,
    }
    if extensions is not None:
        record["extensions"] = extensions
    record["build_artifact_id"] = content_id(
        {key: value for key, value in record.items() if key != "build_artifact_id"}
    )
    return validate_build_artifact(record)


EXTERNAL_ADAPTER_VERSION = "external_source@1"
_GITHUB_URL_RE = re.compile(
    r"^https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$"
)
_COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
_SHA256_REF_RE = re.compile(r"^sha256:[0-9a-f]{64}$")
_EXT_MAX_BYTES = 256 * 1024 * 1024


def _is_external_candidate(candidate: dict[str, Any]) -> bool:
    source_url = str(candidate.get("source_url", ""))
    return candidate.get("source_type") != "local" and not source_url.startswith("local://")


def _dist_version(name: str) -> str | None:
    try:
        return importlib.metadata.version(name)
    except Exception:  # noqa: BLE001 - optional dependency may be absent
        return None


def _external_spec(candidate: dict[str, Any]) -> tuple[dict[str, Any] | None, str]:
    extensions = candidate.get("extensions", {})
    source_url = candidate.get("source_url")
    match = _GITHUB_URL_RE.fullmatch(source_url or "")
    if candidate.get("source_type") != "github" or not match:
        return None, (
            "external source requires source_type=github and "
            "https://github.com/<owner>/<repo> source_url"
        )
    owner, repo = match.group(1), match.group(2)
    commit = candidate.get("fixed_commit")
    if not isinstance(commit, str) or not _COMMIT_RE.fullmatch(commit):
        return None, "external source requires a full 40-hex fixed_commit"
    license_id = candidate.get("license")
    if not isinstance(license_id, str) or not license_id or license_id.lower() == "unknown":
        return None, "external source requires a registered license spdx_id"
    license_text_ref = extensions.get("license_text_ref")
    if (
        not isinstance(license_text_ref, str)
        or not license_text_ref
        or license_text_ref.startswith("/")
        or ".." in PurePosixPath(license_text_ref).parts
    ):
        return None, "external source requires a safe extensions.license_text_ref"
    entry_path = extensions.get("entry_path")
    if (
        not isinstance(entry_path, str)
        or not entry_path
        or entry_path.startswith("/")
        or ".." in PurePosixPath(entry_path).parts
        or not entry_path.endswith(".py")
    ):
        return None, "external source requires a safe extensions.entry_path (*.py)"
    entry_function = extensions.get("entry_function")
    if not isinstance(entry_function, str) or not entry_function.isidentifier():
        return None, "external source requires an extensions.entry_function identifier"
    component = extensions.get("component")
    if component not in {"attention", "gemm"}:
        return None, "external source requires extensions.component attention or gemm"
    call_style = extensions.get("call_style")
    valid_styles = {
        "gemm": {"gemm", "gemm_bmm", "cutlass_sm120_gemm"},
        "attention": {"attention", "attention_positional"},
    }
    if call_style not in valid_styles[component]:
        return None, "external source has invalid extensions.call_style for component"
    language = extensions.get("language")
    if language not in {"python", "triton", "cuda_cpp", "cutlass", "hip"}:
        return None, "external source requires a valid extensions.language"
    source_mode = extensions.get("source_mode", "tarball")
    if source_mode not in {"tarball", "github_files"}:
        return None, "extensions.source_mode must be tarball or github_files"
    include_paths: list[str] = []
    if source_mode == "github_files":
        raw_paths = extensions.get("include_paths")
        if not isinstance(raw_paths, list) or not raw_paths:
            return None, "source_mode=github_files requires extensions.include_paths"
        for item in raw_paths:
            if (
                not isinstance(item, str)
                or not item
                or item.startswith("/")
                or ".." in PurePosixPath(item).parts
            ):
                return None, "extensions.include_paths must contain safe relative paths"
            include_paths.append(item)
        for required in (license_text_ref, entry_path):
            if required not in include_paths:
                include_paths.append(required)
        include_paths = sorted(set(include_paths))
    dtype_support = extensions.get("dtype_support")
    if (
        not isinstance(dtype_support, list)
        or not dtype_support
        or len(set(dtype_support)) != len(dtype_support)
        or any(item not in {"fp32", "fp16", "bf16"} for item in dtype_support)
    ):
        return None, "external source requires extensions.dtype_support subset of fp32/fp16/bf16"
    shape_constraints = extensions.get("shape_constraints")
    if not isinstance(shape_constraints, dict):
        return None, "external source requires extensions.shape_constraints object"
    expected_hash = extensions.get("expected_snapshot_hash")
    if expected_hash is not None and (
        not isinstance(expected_hash, str) or not _SHA256_REF_RE.fullmatch(expected_hash)
    ):
        return None, "extensions.expected_snapshot_hash must be sha256:<64 hex>"
    build_dependencies = extensions.get("build_dependencies", [])
    if not isinstance(build_dependencies, list):
        return None, "extensions.build_dependencies must be an array"
    name = extensions.get("manifest_name")
    if name is None:
        name = f"{owner}/{repo}:{entry_path}:{entry_function}"
    if not isinstance(name, str) or not name:
        return None, "extensions.manifest_name must be a non-empty string"
    return (
        {
            "owner": owner,
            "repo": repo,
            "source_url": source_url,
            "fixed_commit": commit,
            "license_text_ref": license_text_ref,
            "entry_path": entry_path,
            "entry_function": entry_function,
            "component": component,
            "call_style": call_style,
            "language": language,
            "dtype_support": dtype_support,
            "shape_constraints": shape_constraints,
            "expected_snapshot_hash": expected_hash,
            "build_dependencies": build_dependencies,
            "name": name,
            "source_mode": source_mode,
            "include_paths": include_paths,
        },
        "",
    )


def _fetch_external_tarball(source_url: str, commit: str) -> tuple[bytes | None, str]:
    match = _GITHUB_URL_RE.fullmatch(source_url)
    if not match:
        return None, "unsupported external source url"
    owner, repo = match.group(1), match.group(2)
    url = f"https://api.github.com/repos/{owner}/{repo}/tarball/{commit}"
    request = urllib.request.Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": "warp-gauge",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.read(), ""
    except Exception as exc:  # noqa: BLE001 - failure is preserved as build evidence
        return None, f"{type(exc).__name__}: {exc}"


def _fetch_github_file(
    owner: str, repo: str, commit: str, path: str
) -> tuple[bytes | None, str]:
    url = (
        f"https://api.github.com/repos/{owner}/{repo}/contents/"
        f"{quote(path)}?ref={commit}"
    )
    request = urllib.request.Request(
        url,
        headers={
            "Accept": "application/vnd.github.raw",
            "User-Agent": "warp-gauge",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.read(), ""
    except Exception as exc:  # noqa: BLE001 - failure is preserved as build evidence
        return None, f"{type(exc).__name__}: {exc}"


def _extract_tarball(
    data: bytes, dest: Path, *, strip_top: bool
) -> str:
    try:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            members = archive.getmembers()
            if sum(max(member.size, 0) for member in members) > _EXT_MAX_BYTES:
                return "archive exceeds size limit"
            tops: set[str] = set()
            for member in members:
                path = PurePosixPath(member.name)
                if path.is_absolute() or ".." in path.parts:
                    return f"unsafe archive member: {member.name}"
                if member.issym() or member.islnk():
                    link = PurePosixPath(member.linkname)
                    if link.is_absolute() or ".." in link.parts:
                        return f"unsafe archive link: {member.name} -> {member.linkname}"
                elif not (member.isfile() or member.isdir()):
                    return f"unsupported archive member: {member.name}"
                if path.parts:
                    tops.add(path.parts[0])
            if strip_top and len(tops) != 1:
                return "archive must contain a single top-level directory"
            top = next(iter(tops)) if strip_top and tops else None
            hardlinks: list[tuple[Path, str]] = []
            for member in members:
                path = PurePosixPath(member.name)
                parts = path.parts
                if top is not None:
                    if not parts or parts[0] != top:
                        return f"unsafe archive member: {member.name}"
                    parts = parts[1:]
                if not parts:
                    continue
                target = dest.joinpath(*parts)
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                elif member.issym():
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.symlink_to(member.linkname)
                elif member.islnk():
                    hardlinks.append((target, member.linkname))
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    source = archive.extractfile(member)
                    if source is None:
                        return f"unreadable archive member: {member.name}"
                    target.write_bytes(source.read())
                    target.chmod(0o755 if member.mode & 0o111 else 0o644)
            for target, linkname in hardlinks:
                link = PurePosixPath(linkname)
                parts = link.parts
                if top is not None:
                    if not parts or parts[0] != top:
                        return f"unsafe archive link: {linkname}"
                    parts = parts[1:]
                source = dest.joinpath(*parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(source.read_bytes())
    except (tarfile.TarError, OSError) as exc:
        return f"archive error: {exc}"
    return ""


def _canonical_snapshot(root: Path) -> bytes:
    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w") as archive:
            for path in sorted(root.rglob("*")):
                relative = path.relative_to(root).as_posix()
                info = tarfile.TarInfo(relative)
                info.uid = info.gid = 0
                info.uname = info.gname = ""
                info.mtime = 0
                if path.is_dir():
                    info.type = tarfile.DIRTYPE
                    info.mode = 0o755
                    archive.addfile(info)
                elif path.is_file():
                    content = path.read_bytes()
                    info.mode = 0o755 if path.stat().st_mode & 0o111 else 0o644
                    info.size = len(content)
                    archive.addfile(info, io.BytesIO(content))
    return buffer.getvalue()


def _load_external_entry(
    root: Path, entry_path: str, entry_function: str, module_name: str
):
    module_path = root / entry_path
    if not module_path.is_file():
        raise FileNotFoundError(f"entry module not found: {entry_path}")
    spec = importlib.util.spec_from_file_location(module_name, module_path)
    if spec is None or spec.loader is None:
        raise ImportError(f"could not load entry module: {entry_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    function = getattr(module, entry_function, None)
    if not callable(function):
        raise AttributeError(f"entry function not callable: {entry_function}")
    return function


def _call_external(function, call_style: str, *tensors, **kwargs):
    if call_style == "gemm":
        return function(*tensors)
    if call_style == "gemm_bmm":
        a, b = tensors
        return function(a.unsqueeze(0), b.unsqueeze(0)).squeeze(0)
    if call_style == "attention":
        return function(*tensors, **kwargs)
    causal = kwargs.get("causal", False)
    scale = kwargs.get("scale", 0.5)
    return function(*tensors, causal, scale)


def _make_cutlass_sm120_invoke(kernel_cls):
    cache: dict[tuple[Any, ...], tuple[Any, ...]] = {}

    def invoke(a, b):
        try:
            import cutlass
            import cutlass.cute as cute
            import cutlass.torch as cutlass_torch
        except Exception as exc:  # noqa: BLE001 - missing pinned dependency
            raise RuntimeError(
                f"nvidia-cutlass-dsl==4.9.0 is required for cutlass_sm120_gemm: {exc}"
            ) from exc
        if torch is None:
            raise RuntimeError("torch is required for cutlass_sm120_gemm")
        dtype_map = {
            torch.float16: cutlass.Float16,
            torch.bfloat16: cutlass.BFloat16,
        }
        cutlass_dtype = dtype_map.get(a.dtype)
        if cutlass_dtype is None or a.dtype != b.dtype:
            raise TypeError(f"unsupported cutlass_sm120_gemm dtype: {a.dtype}/{b.dtype}")
        key = (tuple(a.shape), tuple(b.shape), a.dtype)
        if key not in cache:
            a_ref = a.unsqueeze(-1).contiguous()
            b_ref = b.T.unsqueeze(-1).contiguous()
            c_ref = torch.empty(
                (a.shape[0], b.shape[1], 1), device=a.device, dtype=a.dtype
            )
            a_cute, a_gpu = cutlass_torch.cute_tensor_like(
                a_ref, cutlass_dtype, True, 16
            )
            b_cute, b_gpu = cutlass_torch.cute_tensor_like(
                b_ref, cutlass_dtype, True, 16
            )
            c_cute, c_gpu = cutlass_torch.cute_tensor_like(
                c_ref, cutlass_dtype, True, 16
            )
            kernel = kernel_cls(cutlass.Float32, (128, 128, 64), 4)
            max_active_clusters = cutlass.utils.HardwareInfo().get_max_active_clusters(1)
            stream = cutlass_torch.default_stream()
            try:
                compiled = cute.compile(
                    kernel, a_cute, b_cute, c_cute, max_active_clusters, stream
                )
            except Exception as exc:  # noqa: BLE001 - compilation failure is informative
                raise RuntimeError(
                    f"cutlass_sm120_gemm compile failed: {type(exc).__name__}: {exc}"
                ) from exc
            cache[key] = (
                a_cute,
                b_cute,
                c_cute,
                c_gpu,
                compiled,
                stream,
                a_gpu,
                b_gpu,
            )
        (
            a_cute,
            b_cute,
            c_cute,
            c_gpu,
            compiled,
            stream,
            a_gpu,
            b_gpu,
        ) = cache[key]
        a_gpu.squeeze(-1).copy_(a)
        b_gpu.squeeze(-1).copy_(b.T)
        compiled(a_cute, b_cute, c_cute, stream)
        return c_gpu.squeeze(-1).clone()

    return invoke


def _make_external_invoke(function, call_style: str):
    if call_style == "cutlass_sm120_gemm":
        return _make_cutlass_sm120_invoke(function)

    def invoke(*args, **kwargs):
        return _call_external(function, call_style, *args, **kwargs)

    return invoke


def _verify_external_snapshot(
    snapshot: bytes, spec: dict[str, Any]
) -> tuple[bool, str]:
    if torch is None:
        return False, "torch is not installed; isolated build cannot be verified"
    if not torch.cuda.is_available():
        return False, "CUDA is not available; isolated build cannot be verified"
    with tempfile.TemporaryDirectory(prefix="warp-gauge-ext-build-") as tmp:
        root = Path(tmp)
        error = _extract_tarball(snapshot, root, strip_top=False)
        if error:
            return False, error
        try:
            function = _load_external_entry(
                root,
                spec["entry_path"],
                spec["entry_function"],
                f"warp_gauge_ext_verify_{spec['fixed_commit'][:12]}",
            )
            invoke = _make_external_invoke(function, spec["call_style"])
            if spec["component"] == "gemm":
                smoke = 512 if spec["call_style"] == "cutlass_sm120_gemm" else 32
                a = torch.randn(smoke, smoke, device="cuda", dtype=torch.float16)
                b = torch.randn(smoke, smoke, device="cuda", dtype=torch.float16)
                out = invoke(a, b)
                expected = (smoke, smoke)
            else:
                q = torch.randn(1, 1, 128, 64, device="cuda", dtype=torch.float16)
                out = invoke(q, q, q, causal=False, scale=0.5)
                expected = (1, 1, 128, 64)
            torch.cuda.synchronize()
            if tuple(out.shape) != expected:
                return False, f"unexpected output shape: {tuple(out.shape)}"
            if not bool(torch.isfinite(out).all()):
                return False, "built kernel produced non-finite output"
        except Exception as exc:  # noqa: BLE001 - the message is the build evidence
            return False, f"{type(exc).__name__}: {exc}"
    return True, "external entry compiled and produced finite output"


def _external_manifest(
    candidate: dict[str, Any],
    spec: dict[str, Any],
    *,
    build_artifact_id: str | None,
    builder_digest: str,
) -> dict[str, Any]:
    dependencies = spec["build_dependencies"] or [
        {
            "name": "torch",
            "version": getattr(torch, "__version__", "unknown"),
            "source": "https://pytorch.org",
        },
        {
            "name": "triton",
            "version": getattr(triton, "__version__", "unknown"),
            "source": "https://triton-lang.org",
        },
    ]
    manifest = {
        "schema_version": "implementation_manifest@1",
        "name": spec["name"],
        "component": spec["component"],
        "language": spec["language"],
        "visibility": candidate["visibility"],
        "license": _license_payload(candidate["license"], spec["license_text_ref"]),
        "dtype_support": spec["dtype_support"],
        "shape_constraints": spec["shape_constraints"],
        "alignment_constraints": {},
        "build_mode": "source",
        "build_dependencies": dependencies,
        "source_url": candidate["source_url"],
        "source_commit": candidate["fixed_commit"],
        "build_artifact_id": build_artifact_id,
        "adapter_version": EXTERNAL_ADAPTER_VERSION,
        "extensions": {
            "candidate_id": candidate["candidate_id"],
            "builder_digest": builder_digest,
            "source_type": "github",
            "external": {
                "entry_path": spec["entry_path"],
                "entry_function": spec["entry_function"],
                "call_style": spec["call_style"],
                "license_text_ref": spec["license_text_ref"],
                "source_mode": spec["source_mode"],
                "snapshot_paths": spec["include_paths"],
                "snapshot_format": "canonical-tar-gz",
            },
        },
    }
    return normalize_manifest(manifest)


def _build_external_candidate(
    data_dir: Path,
    candidate: dict[str, Any],
    spec: dict[str, Any],
    store: "RetrievalStore",
) -> dict[str, Any]:
    candidate_id = candidate["candidate_id"]
    descriptor = {
        "build_mode": "source",
        "builder": "external-source-build@1",
        "candidate_id": candidate_id,
        "call_style": spec["call_style"],
        "entry_function": spec["entry_function"],
        "entry_path": spec["entry_path"],
        "python": platform.python_version(),
        "source_commit": candidate["fixed_commit"],
        "source_mode": spec["source_mode"],
        "source_type": "github",
        "source_url": candidate["source_url"],
        "torch": getattr(torch, "__version__", None),
        "triton": getattr(triton, "__version__", None),
    }
    if spec["source_mode"] == "github_files":
        descriptor["include_paths"] = spec["include_paths"]
    if spec["call_style"] == "cutlass_sm120_gemm":
        descriptor["cutlass_dsl"] = _dist_version("nvidia-cutlass-dsl")
    builder_digest = "sha256:" + sha256_hex(canonical_json(descriptor))
    prebuild = _external_manifest(
        candidate,
        spec,
        build_artifact_id=None,
        builder_digest=builder_digest,
    )
    impl_id = implementation_id(prebuild)
    build_extensions = {
        "source_type": "github",
        "source_mode": spec["source_mode"],
        "source_url": candidate["source_url"],
        "source_commit": candidate["fixed_commit"],
        "entry_path": spec["entry_path"],
        "entry_function": spec["entry_function"],
        "call_style": spec["call_style"],
        "license_text_ref": spec["license_text_ref"],
    }
    if spec["source_mode"] == "github_files":
        build_extensions["snapshot_paths"] = spec["include_paths"]

    def failed(reason: str) -> dict[str, Any]:
        build = _build_record(
            candidate_id=candidate_id,
            impl_id=impl_id,
            source_commit=candidate["fixed_commit"],
            builder_digest=builder_digest,
            status="failed",
            build_mode="source",
            artifact_hash=None,
            reason=reason,
            extensions=build_extensions,
        )
        store.builds.append(build)
        return build

    with tempfile.TemporaryDirectory(prefix="warp-gauge-ext-src-") as tmp:
        root = Path(tmp)
        if spec["source_mode"] == "github_files":
            for rel in spec["include_paths"]:
                data, error = _fetch_github_file(
                    spec["owner"], spec["repo"], candidate["fixed_commit"], rel
                )
                if data is None:
                    return failed(f"external source fetch failed: {rel}: {error}")
                target = root / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
        else:
            tarball, error = _fetch_external_tarball(
                candidate["source_url"], candidate["fixed_commit"]
            )
            if tarball is None:
                return failed(f"external source fetch failed: {error}")
            extract_error = _extract_tarball(tarball, root, strip_top=True)
            if extract_error:
                return failed(f"external source archive rejected: {extract_error}")
        if not (root / spec["license_text_ref"]).is_file():
            return failed(f"license text ref not found: {spec['license_text_ref']}")
        if not (root / spec["entry_path"]).is_file():
            return failed(f"entry module not found: {spec['entry_path']}")
        snapshot = _canonical_snapshot(root)
    artifact_hash = sha256_hex(snapshot)
    if spec["expected_snapshot_hash"] is not None:
        actual = f"sha256:{artifact_hash}"
        if actual != spec["expected_snapshot_hash"]:
            return failed(
                f"snapshot hash mismatch: expected {spec['expected_snapshot_hash']} got {actual}"
            )
    verified, detail = _verify_external_snapshot(snapshot, spec)
    build = _build_record(
        candidate_id=candidate_id,
        impl_id=impl_id,
        source_commit=candidate["fixed_commit"],
        builder_digest=builder_digest,
        status="built" if verified else "failed",
        build_mode="source",
        artifact_hash=artifact_hash if verified else None,
        reason=None if verified else detail,
        extensions=build_extensions,
    )
    artifacts = ArtifactStore(data_dir)
    build_dir = f"builds/{build['build_artifact_id']}"
    snapshot_ref = artifacts.put_bytes(
        f"{build_dir}/source.tar.gz", snapshot, "application/gzip"
    )
    build_report = {
        "build_artifact_id": build["build_artifact_id"],
        "candidate": candidate,
        "builder": descriptor,
        "verification": {"status": "passed" if verified else "failed", "detail": detail},
        "prebuild_manifest": prebuild,
        "prebuild_impl_id": impl_id,
        "snapshot": snapshot_ref,
    }
    artifacts.put_bytes(
        f"{build_dir}/build_report.json",
        canonical_json(build_report).encode("utf-8"),
        "application/json",
    )
    artifacts.put_bytes(
        f"{build_dir}/prebuild_manifest.json",
        canonical_json(prebuild).encode("utf-8"),
        "application/json",
    )
    if verified:
        final_manifest = _external_manifest(
            candidate,
            spec,
            build_artifact_id=build["build_artifact_id"],
            builder_digest=builder_digest,
        )
        final_manifest["extensions"]["prebuild_impl_id"] = impl_id
        final_manifest = normalize_manifest(final_manifest)
        artifacts.put_bytes(
            f"{build_dir}/manifest.json",
            canonical_json(final_manifest).encode("utf-8"),
            "application/json",
        )
        _append_manifest(data_dir, final_manifest, implementation_id(final_manifest))
    store.builds.append(build)
    return build


def external_invoke(
    data_dir: Path | str, build_artifact_id: str, manifest: dict[str, Any]
):
    """Load a measured callable from the content-addressed external snapshot."""
    data_path = Path(data_dir)
    external = manifest.get("extensions", {}).get("external", {})
    source_root = data_path / "sources" / build_artifact_id
    if not (source_root / ".ready").exists():
        snapshot_path = ArtifactStore(data_path).resolve(
            f"builds/{build_artifact_id}/source.tar.gz"
        )
        if not snapshot_path.is_file():
            _fail("build_artifact_id", "external source snapshot is missing", code="not_found")
        parent = source_root.parent
        parent.mkdir(parents=True, exist_ok=True)
        tmp = Path(tempfile.mkdtemp(prefix="warp-gauge-source-", dir=parent))
        error = _extract_tarball(snapshot_path.read_bytes(), tmp, strip_top=False)
        if error:
            raise ContractError("validation_error", "source.tar.gz", error)
        (tmp / ".ready").write_text("ok", encoding="utf-8")
        if source_root.exists():
            raise ContractError(
                "validation_error",
                "sources",
                f"source cache exists without ready marker: {source_root}",
            )
        tmp.rename(source_root)
    function = _load_external_entry(
        source_root,
        external["entry_path"],
        external["entry_function"],
        f"warp_gauge_external_{build_artifact_id[:16]}",
    )
    return _make_external_invoke(function, external["call_style"])


def build_candidate(root: Path | str, candidate_id: str) -> dict[str, Any]:
    """Gate-checked isolated build. Returns the committed BuildArtifact record."""
    data_dir = Path(root)
    store = RetrievalStore(data_dir)
    candidate = store.candidates.get(candidate_id)
    if candidate is None:
        _fail("candidate_id", "unknown candidate", code="not_found")
    status = store.decisions.status(candidate_id)
    if status != "approved":
        raise ContractError(
            code="gate_not_approved",
            field="gate_status",
            message=f"candidate gate status is {status}; only approved candidates may build",
        )

    extensions = candidate.get("extensions", {})
    from .local_cuda import (
        LOCAL_CUDA_ADAPTER_VERSION,
        build_local_cuda_candidate,
        is_local_cuda_candidate,
        local_cuda_spec,
    )

    if (
        is_local_cuda_candidate(candidate)
        or extensions.get("adapter_version") == LOCAL_CUDA_ADAPTER_VERSION
    ):
        spec, error = local_cuda_spec(candidate)
        if spec is None:
            descriptor = {
                "build_mode": extensions.get("local_cuda", {}).get("mode")
                if isinstance(extensions.get("local_cuda"), dict)
                else "source",
                "candidate_id": candidate_id,
                "local_cuda_error": error,
            }
            build = _build_record(
                candidate_id=candidate_id,
                impl_id=content_id(
                    {"candidate_id": candidate_id, "local_cuda_error": error}
                ),
                source_commit=candidate.get("fixed_commit"),
                builder_digest="sha256:" + sha256_hex(canonical_json(descriptor)),
                status="failed",
                build_mode=(
                    "binary"
                    if isinstance(extensions.get("local_cuda"), dict)
                    and extensions["local_cuda"].get("mode") == "binary"
                    else "source"
                ),
                artifact_hash=None,
                reason=error,
                extensions={
                    "source_type": "local_cuda",
                    "local_cuda_error": error,
                },
            )
            store.builds.append(build)
            return build
        return build_local_cuda_candidate(data_dir, candidate, spec, store)
    if _is_external_candidate(candidate):
        spec, error = _external_spec(candidate)
        if spec is None:
            descriptor = {
                "build_mode": "source",
                "candidate_id": candidate_id,
                "source_commit": candidate.get("fixed_commit"),
                "source_url": candidate.get("source_url"),
            }
            builder_digest = "sha256:" + sha256_hex(canonical_json(descriptor))
            build = _build_record(
                candidate_id=candidate_id,
                impl_id=content_id(
                    {"candidate_id": candidate_id, "external_spec_error": error}
                ),
                source_commit=candidate.get("fixed_commit"),
                builder_digest=builder_digest,
                status="failed",
                build_mode="source",
                artifact_hash=None,
                reason=error,
                extensions={
                    "source_type": candidate.get("source_type"),
                    "source_url": candidate.get("source_url"),
                },
            )
            store.builds.append(build)
            return build
        return _build_external_candidate(data_dir, candidate, spec, store)

    adapter_version = extensions.get("adapter_version")
    base = _adapter_manifest(adapter_version) if isinstance(adapter_version, str) else None
    if base is None:
        raise ContractError(
            code="no_builder",
            field="extensions.adapter_version",
            message="no registered adapter invoke for this candidate",
        )

    descriptor = _builder_descriptor(candidate_id, candidate["fixed_commit"])
    builder_digest = "sha256:" + sha256_hex(canonical_json(descriptor))
    prebuild = _manifest_for_candidate(
        candidate,
        base=base,
        build_artifact_id=None,
        builder_digest=builder_digest,
    )
    impl_id = implementation_id(prebuild)

    head = _git(data_dir, "rev-parse", "HEAD").stdout.strip()
    if head != candidate["fixed_commit"]:
        build = _build_record(
            candidate_id=candidate_id,
            impl_id=impl_id,
            source_commit=candidate["fixed_commit"],
            builder_digest=builder_digest,
            status="failed",
            build_mode="source",
            artifact_hash=None,
            reason=f"fixed commit {candidate['fixed_commit']} is not current HEAD {head}",
        )
        store.builds.append(build)
        return build

    toplevel = Path(
        _git(data_dir, "rev-parse", "--show-toplevel").stdout.strip()
    )
    snapshot, error = _snapshot(toplevel, candidate["fixed_commit"])
    if snapshot is None:
        build = _build_record(
            candidate_id=candidate_id,
            impl_id=impl_id,
            source_commit=candidate["fixed_commit"],
            builder_digest=builder_digest,
            status="failed",
            build_mode="source",
            artifact_hash=None,
            reason=f"source snapshot failed: {error}",
        )
        store.builds.append(build)
        return build

    verified, detail = _verify_snapshot(
        snapshot, candidate.get("extensions", {}).get("adapter_version")
    )
    artifact_hash = sha256_hex(snapshot) if verified else None
    build = _build_record(
        candidate_id=candidate_id,
        impl_id=impl_id,
        source_commit=candidate["fixed_commit"],
        builder_digest=builder_digest,
        status="built" if verified else "failed",
        build_mode="source",
        artifact_hash=artifact_hash,
        reason=None if verified else detail,
    )

    artifacts = ArtifactStore(data_dir)
    build_dir = f"builds/{build['build_artifact_id']}"
    snapshot_ref = artifacts.put_bytes(
        f"{build_dir}/source.tar.gz", snapshot, "application/gzip"
    )
    build_report = {
        "build_artifact_id": build["build_artifact_id"],
        "candidate": candidate,
        "builder": descriptor,
        "verification": {"status": "passed" if verified else "failed", "detail": detail},
        "prebuild_manifest": prebuild,
        "prebuild_impl_id": impl_id,
        "snapshot": snapshot_ref,
    }
    artifacts.put_bytes(
        f"{build_dir}/build_report.json",
        canonical_json(build_report).encode("utf-8"),
        "application/json",
    )
    artifacts.put_bytes(
        f"{build_dir}/prebuild_manifest.json",
        canonical_json(prebuild).encode("utf-8"),
        "application/json",
    )

    if verified:
        final_manifest = _manifest_for_candidate(
            candidate,
            base=base,
            build_artifact_id=build["build_artifact_id"],
            builder_digest=builder_digest,
        )
        final_manifest["extensions"]["prebuild_impl_id"] = impl_id
        final_manifest = normalize_manifest(final_manifest)
        artifacts.put_bytes(
            f"{build_dir}/manifest.json",
            canonical_json(final_manifest).encode("utf-8"),
            "application/json",
        )
        _append_manifest(data_dir, final_manifest, implementation_id(final_manifest))

    store.builds.append(build)
    return build


def _append_manifest(data_dir: Path, manifest: dict[str, Any], impl_id: str) -> None:
    path = data_dir / "manifests.jsonl"
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip() and json.loads(line).get("impl_id") == impl_id:
                return
    with path.open("a", encoding="utf-8") as handle:
        handle.write(canonical_json({"impl_id": impl_id, "manifest": manifest}))
        handle.write("\n")


def built_manifest(data_dir: Path | str, build_artifact_id: str) -> dict[str, Any]:
    build = BuildStore(data_dir).get(build_artifact_id)
    if build is None:
        _fail("build_artifact_id", "unknown build artifact", code="not_found")
    if build["status"] != "built":
        _fail("status", "only built artifacts can be measured", code="not_built")
    path = ArtifactStore(data_dir).resolve(
        f"builds/{build_artifact_id}/manifest.json"
    )
    if not path.exists():
        _fail("build_artifact_id", "build manifest is missing", code="not_found")
    return normalize_manifest(json.loads(path.read_text(encoding="utf-8")))
