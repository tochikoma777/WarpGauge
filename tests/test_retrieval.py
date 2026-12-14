import json

import pytest

from warp_gauge.canonical import sha256_hex
from warp_gauge.errors import ContractError
from warp_gauge.manifest import implementation_id
from warp_gauge.retrieval import (
    RetrievalStore,
    build_candidate,
    built_manifest,
    seal_candidate,
    seal_gate_decision,
)

COMMIT = "a" * 40
SNAPSHOT = b"source snapshot"

BASE_MANIFEST = {
    "schema_version": "implementation_manifest@1",
    "name": "local-triton-attention",
    "component": "attention",
    "language": "triton",
    "visibility": "private",
    "license": {
        "spdx_id": "Apache-2.0",
        "text_ref": "LICENSE",
        "redistribution": "allowed",
        "result_publication": "allowed",
    },
    "dtype_support": ["fp32", "fp16", "bf16"],
    "shape_constraints": {"D": [64]},
    "alignment_constraints": {"head_dim_multiple": 64},
    "build_mode": "source",
    "build_dependencies": [],
    "source_url": None,
    "source_commit": COMMIT,
    "build_artifact_id": None,
    "adapter_version": "triton_attention_fwd@1",
    "extensions": {},
}


def candidate_payload(*, visibility="public"):
    return {
        "source_url": "local://warp-gauge",
        "source_type": "local",
        "fixed_commit": COMMIT,
        "license": "Apache-2.0",
        "retrieved_at": "2026-12-12T00:00:00Z",
        "hardware": "RTX 5060 Laptop 8GB",
        "dtype": "fp16",
        "claimed_metrics": [],
        "gate_status": "pending",
        "visibility": visibility,
        "extensions": {"adapter_version": "triton_attention_fwd@1"},
    }


def approve(store, candidate_id):
    return store.decide(
        candidate_id,
        decision="approved",
        reason=None,
        decided_by="负责人",
    )[0]


class FakeResult:
    def __init__(self, stdout):
        self.stdout = stdout
        self.stderr = ""
        self.returncode = 0


def test_candidate_sealing_is_deterministic_and_idempotent(tmp_path):
    first = seal_candidate(candidate_payload())
    second = seal_candidate(candidate_payload())
    assert first["candidate_id"] == second["candidate_id"]
    assert first["visibility"] == "public"

    store = RetrievalStore(tmp_path)
    stored, created = store.submit(candidate_payload())
    assert created is True
    duplicate, created = store.submit(candidate_payload())
    assert created is False
    assert duplicate["candidate_id"] == stored["candidate_id"]
    assert len(store.candidates.all()) == 1


def test_candidate_rejects_invalid_visibility():
    payload = candidate_payload()
    payload["visibility"] = "secret"
    with pytest.raises(ContractError):
        seal_candidate(payload)


def test_gate_requires_reason_only_for_rejection(tmp_path):
    store = RetrievalStore(tmp_path)
    card, _ = store.submit(candidate_payload())
    with pytest.raises(ContractError):
        store.decide(
            card["candidate_id"],
            decision="rejected",
            reason=None,
            decided_by="负责人",
        )
    with pytest.raises(ContractError):
        store.decide(
            card["candidate_id"],
            decision="approved",
            reason="not allowed",
            decided_by="负责人",
        )
    rejected, _ = store.decide(
        card["candidate_id"],
        decision="rejected",
        reason="license review failed",
        decided_by="负责人",
    )
    assert store.decisions.status(card["candidate_id"]) == "rejected"
    assert rejected["reason"] == "license review failed"


def test_latest_gate_decision_wins(tmp_path):
    store = RetrievalStore(tmp_path)
    card, _ = store.submit(candidate_payload())
    approve(store, card["candidate_id"])
    store.decide(
        card["candidate_id"],
        decision="rejected",
        reason="superseded",
        decided_by="负责人",
    )
    assert store.decisions.status(card["candidate_id"]) == "rejected"


def test_build_requires_approval(tmp_path):
    store = RetrievalStore(tmp_path)
    card, _ = store.submit(candidate_payload())
    with pytest.raises(ContractError) as excinfo:
        build_candidate(tmp_path, card["candidate_id"])
    assert excinfo.value.code == "gate_not_approved"


def test_build_records_snapshot_and_manifest(tmp_path, monkeypatch):
    store = RetrievalStore(tmp_path)
    card, _ = store.submit(candidate_payload())
    approve(store, card["candidate_id"])

    monkeypatch.setattr("warp_gauge.retrieval._git", lambda root, *args: FakeResult(COMMIT))
    monkeypatch.setattr(
        "warp_gauge.retrieval._adapter_manifest",
        lambda adapter_version: dict(BASE_MANIFEST),
    )
    monkeypatch.setattr(
        "warp_gauge.retrieval._snapshot", lambda root, commit: (SNAPSHOT, "")
    )
    monkeypatch.setattr(
        "warp_gauge.retrieval._verify_snapshot",
        lambda snapshot, adapter_version: (
            True,
            "kernel compiled and produced finite output",
        ),
    )

    build = build_candidate(tmp_path, card["candidate_id"])
    assert build["status"] == "built"
    assert build["build_mode"] == "source"
    assert build["artifact_hash"] == sha256_hex(SNAPSHOT)
    assert build["builder_digest"].startswith("sha256:")
    build_dir = tmp_path / "builds" / build["build_artifact_id"]
    assert (build_dir / "source.tar.gz").exists()
    assert (build_dir / "build_report.json").exists()

    manifest = built_manifest(tmp_path, build["build_artifact_id"])
    assert manifest["build_artifact_id"] == build["build_artifact_id"]
    assert manifest["source_commit"] == COMMIT
    assert manifest["extensions"]["prebuild_impl_id"] == build["impl_id"]
    assert implementation_id(manifest) != build["impl_id"]
    lines = (tmp_path / "manifests.jsonl").read_text(encoding="utf-8").splitlines()
    assert json.loads(lines[0])["impl_id"] == implementation_id(manifest)


def test_failed_build_keeps_reason_and_no_manifest(tmp_path, monkeypatch):
    store = RetrievalStore(tmp_path)
    card, _ = store.submit(candidate_payload())
    approve(store, card["candidate_id"])

    monkeypatch.setattr("warp_gauge.retrieval._git", lambda root, *args: FakeResult(COMMIT))
    monkeypatch.setattr(
        "warp_gauge.retrieval._adapter_manifest",
        lambda adapter_version: dict(BASE_MANIFEST),
    )
    monkeypatch.setattr(
        "warp_gauge.retrieval._snapshot", lambda root, commit: (SNAPSHOT, "")
    )
    monkeypatch.setattr(
        "warp_gauge.retrieval._verify_snapshot",
        lambda snapshot, adapter_version: (False, "compile boom"),
    )

    build = build_candidate(tmp_path, card["candidate_id"])
    assert build["status"] == "failed"
    assert build["artifact_hash"] is None
    assert build["reason"] == "compile boom"
    assert not (tmp_path / "manifests.jsonl").exists()
    with pytest.raises(ContractError) as excinfo:
        built_manifest(tmp_path, build["build_artifact_id"])
    assert excinfo.value.code == "not_built"


def test_build_rejects_stale_fixed_commit(tmp_path, monkeypatch):
    store = RetrievalStore(tmp_path)
    card, _ = store.submit(candidate_payload())
    approve(store, card["candidate_id"])
    monkeypatch.setattr("warp_gauge.retrieval._git", lambda root, *args: FakeResult("b" * 40))
    build = build_candidate(tmp_path, card["candidate_id"])
    assert build["status"] == "failed"
    assert "not current HEAD" in build["reason"]


def external_candidate_payload(**extension_overrides):
    extensions = {
        "entry_path": "kernel.py",
        "entry_function": "gemm",
        "component": "gemm",
        "call_style": "gemm",
        "language": "triton",
        "dtype_support": ["fp16"],
        "shape_constraints": {"M": [1, 17], "N": [1, 19], "K": [1, 23]},
        "license_text_ref": "LICENSE",
    }
    extensions.update(extension_overrides)
    return {
        "source_url": "https://github.com/example/kernels",
        "source_type": "github",
        "fixed_commit": COMMIT,
        "license": "MIT",
        "retrieved_at": "2026-12-14T00:00:00Z",
        "hardware": "RTX 5060 Laptop 8GB",
        "dtype": "fp16",
        "claimed_metrics": [],
        "gate_status": "pending",
        "visibility": "public",
        "extensions": extensions,
    }


def external_tarball(source="def gemm(a, b):\n    return a + b\n"):
    import io
    import tarfile

    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        for name, text in {
            "kernels-commit/kernel.py": source,
            "kernels-commit/LICENSE": "MIT License\n",
        }.items():
            data = text.encode("utf-8")
            info = tarfile.TarInfo(name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def test_external_build_records_snapshot_and_manifest(tmp_path, monkeypatch):
    from warp_gauge.retrieval import external_invoke

    store = RetrievalStore(tmp_path)
    card, _ = store.submit(external_candidate_payload())
    approve(store, card["candidate_id"])
    monkeypatch.setattr(
        "warp_gauge.retrieval._fetch_external_tarball",
        lambda source_url, commit: (external_tarball(), ""),
    )
    monkeypatch.setattr(
        "warp_gauge.retrieval._verify_external_snapshot",
        lambda snapshot, spec: (True, "external entry compiled and produced finite output"),
    )

    build = build_candidate(tmp_path, card["candidate_id"])
    assert build["status"] == "built"
    assert build["artifact_hash"] == sha256_hex(
        __import__("pathlib").Path(
            tmp_path / "builds" / build["build_artifact_id"] / "source.tar.gz"
        ).read_bytes()
    )
    assert build["extensions"]["entry_path"] == "kernel.py"
    assert build["extensions"]["source_url"] == "https://github.com/example/kernels"
    manifest = built_manifest(tmp_path, build["build_artifact_id"])
    assert manifest["adapter_version"] == "external_source@1"
    assert manifest["source_commit"] == COMMIT
    assert manifest["license"]["text_ref"] == "LICENSE"
    assert manifest["dtype_support"] == ["fp16"]
    assert manifest["shape_constraints"]["M"] == [1, 17]
    assert manifest["extensions"]["external"]["entry_function"] == "gemm"
    assert manifest["extensions"]["prebuild_impl_id"] == build["impl_id"]
    assert implementation_id(manifest) != build["impl_id"]

    invoke = external_invoke(tmp_path, build["build_artifact_id"], manifest)
    assert invoke(2, 3) == 5


def test_external_build_missing_commit_keeps_reason(tmp_path, monkeypatch):
    store = RetrievalStore(tmp_path)
    card, _ = store.submit(external_candidate_payload())
    approve(store, card["candidate_id"])
    monkeypatch.setattr(
        "warp_gauge.retrieval._fetch_external_tarball",
        lambda source_url, commit: (None, "HTTPError: HTTP Error 404: Not Found"),
    )
    build = build_candidate(tmp_path, card["candidate_id"])
    assert build["status"] == "failed"
    assert build["artifact_hash"] is None
    assert "external source fetch failed" in build["reason"]
    assert "404" in build["reason"]
    assert not (tmp_path / "builds" / build["build_artifact_id"] / "manifest.json").exists()


def test_external_build_requires_license_text_ref(tmp_path, monkeypatch):
    store = RetrievalStore(tmp_path)
    payload = external_candidate_payload()
    del payload["extensions"]["license_text_ref"]
    card, _ = store.submit(payload)
    approve(store, card["candidate_id"])
    monkeypatch.setattr(
        "warp_gauge.retrieval._fetch_external_tarball",
        lambda source_url, commit: (_ for _ in ()).throw(AssertionError("should not fetch")),
    )
    build = build_candidate(tmp_path, card["candidate_id"])
    assert build["status"] == "failed"
    assert "license_text_ref" in build["reason"]


def test_external_build_rejects_snapshot_hash_mismatch(tmp_path, monkeypatch):
    store = RetrievalStore(tmp_path)
    card, _ = store.submit(
        external_candidate_payload(expected_snapshot_hash="sha256:" + "0" * 64)
    )
    approve(store, card["candidate_id"])
    monkeypatch.setattr(
        "warp_gauge.retrieval._fetch_external_tarball",
        lambda source_url, commit: (external_tarball(), ""),
    )
    build = build_candidate(tmp_path, card["candidate_id"])
    assert build["status"] == "failed"
    assert "snapshot hash mismatch" in build["reason"]


def test_external_github_files_build_uses_declared_paths(tmp_path, monkeypatch):
    store = RetrievalStore(tmp_path)
    card, _ = store.submit(
        external_candidate_payload(
            source_mode="github_files", include_paths=["kernel.py"]
        )
    )
    approve(store, card["candidate_id"])
    files = {
        "kernel.py": b"def gemm(a, b):\n    return a + b\n",
        "LICENSE": b"MIT License\n",
    }
    monkeypatch.setattr(
        "warp_gauge.retrieval._fetch_github_file",
        lambda owner, repo, commit, path: (
            (files[path], "") if path in files else (None, "HTTPError: HTTP Error 404")
        ),
    )
    monkeypatch.setattr(
        "warp_gauge.retrieval._verify_external_snapshot",
        lambda snapshot, spec: (True, "external entry compiled and produced finite output"),
    )
    build = build_candidate(tmp_path, card["candidate_id"])
    assert build["status"] == "built"
    assert build["extensions"]["source_mode"] == "github_files"
    assert build["extensions"]["snapshot_paths"] == ["LICENSE", "kernel.py"]
    manifest = built_manifest(tmp_path, build["build_artifact_id"])
    assert manifest["extensions"]["external"]["source_mode"] == "github_files"
    assert manifest["extensions"]["external"]["snapshot_paths"] == ["LICENSE", "kernel.py"]


def test_external_github_files_missing_path_fails(tmp_path, monkeypatch):
    store = RetrievalStore(tmp_path)
    card, _ = store.submit(
        external_candidate_payload(
            source_mode="github_files", include_paths=["kernel.py"]
        )
    )
    approve(store, card["candidate_id"])
    monkeypatch.setattr(
        "warp_gauge.retrieval._fetch_github_file",
        lambda owner, repo, commit, path: (
            (b"MIT License\n", "") if path == "LICENSE" else (None, "HTTPError: HTTP Error 404")
        ),
    )
    build = build_candidate(tmp_path, card["candidate_id"])
    assert build["status"] == "failed"
    assert "external source fetch failed" in build["reason"]
    assert "kernel.py" in build["reason"]
