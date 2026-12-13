"""Stage-4 retrieval loop: candidate cards, human gate and isolated build.

The store keeps three append-only JSONL files under the data root:

- ``candidates.jsonl``: CandidateCard @1 records
- ``gate_decisions.jsonl``: GateDecision @1 records (latest decision wins)
- ``builds.jsonl``: BuildArtifact @1 records

Nothing here writes a performance truth. Build evidence only feeds a manifest
that must still pass the correctness gate and a real timing run.
"""

from __future__ import annotations

import importlib.util
import io
import json
import platform
import subprocess
import tarfile
import tempfile
from pathlib import Path, PurePosixPath
from typing import Any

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
            if kind == "attention":
                q = torch.randn(1, 1, 4, 64, device="cuda", dtype=torch.float16)
                out = module.triton_attention(q, q, q, causal=False)
                expected = q.shape
            else:
                a = torch.randn(32, 32, device="cuda", dtype=torch.float16)
                b = torch.randn(32, 32, device="cuda", dtype=torch.float16)
                out = module.triton_gemm(a, b)
                expected = (32, 32)
            torch.cuda.synchronize()
            if out.shape != expected:
                return False, f"unexpected output shape: {tuple(out.shape)}"
            if not bool(torch.isfinite(out).all()):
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
    record["build_artifact_id"] = content_id(
        {key: value for key, value in record.items() if key != "build_artifact_id"}
    )
    return validate_build_artifact(record)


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
