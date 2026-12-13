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
