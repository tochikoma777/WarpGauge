from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from warp_gauge.api import create_app
from warp_gauge.errors import ContractError
from warp_gauge.evaluations import (
    EvaluationStore,
    LabelStore,
    create_label,
    evaluate_revision,
    get_evaluation,
    list_evaluations,
)
from warp_gauge.records import ArtifactStore, RecordStore, new_record, uuid7
from warp_gauge.retrieval import RetrievalStore
from warp_gauge.revisions import RevisionStore

from test_revisions import _create, make_fixture

RECIPE = {
    "component": "activation",
    "shape_id": "act_1d_odd",
    "dtype": "fp32",
    "seed": 0,
    "distribution": "normal",
}


def _setup(tmp_path: Path) -> tuple[dict, dict]:
    fixture = make_fixture(tmp_path)
    record, _ = _create(RevisionStore(tmp_path), fixture["impl_id"], "// eval edit\n")
    return fixture, record


def _fake_built(root: Path, revision_id: str) -> dict:
    return {
        "build_artifact_id": "c" * 64,
        "candidate_id": "d" * 64,
        "impl_id": "e" * 64,
        "source_commit": "revision-test",
        "builder_digest": "sha256:" + "f" * 64,
        "created_at": "2026-12-20T00:00:00Z",
        "status": "built",
        "build_mode": "source",
        "artifact_hash": "9" * 64,
        "reason": None,
        "extensions": {"revision_id": revision_id},
    }


def _fake_run_record(root: Path, build_artifact_id: str, revision_id: str) -> tuple[str, str]:
    run_id = uuid7()
    artifacts = ArtifactStore(root)
    ref = artifacts.put_bytes(
        f"runs/{run_id}/samples.json", b"{}", "application/json"
    )
    record = new_record(
        impl_id="e" * 64,
        run_class="timing",
        protocol_id="1" * 64,
        shape_matrix_id="2" * 64,
        input_trace_hash="3" * 64,
        env_fingerprint_id="4" * 64,
        code_version="test",
        config_hash="5" * 64,
        seed=0,
        adapter_version="local_cuda@1",
        status="succeeded",
        raw_artifacts=[ref],
        samples=[{"iteration": 0, "elapsed_ms": 0.01}],
        error_summary=None,
        lineage={
            "source_commit": "revision-test",
            "build_artifact_id": build_artifact_id,
            "reference_id": "6" * 64,
            "correctness_report_id": "7" * 64,
            "parent_record_hashes": [],
        },
        extensions={
            "revision_id": revision_id,
            "visibility": "private",
            "component": "activation",
            "dtype": "fp32",
            "shape_id": "act_1d_odd",
        },
        run_id=run_id,
    )
    RecordStore(root).append(record)
    return run_id, record["record_hash"]


def test_formal_evaluation_requires_explicit_human_approval(tmp_path: Path) -> None:
    _fixture, revision = _setup(tmp_path)
    before_events = EvaluationStore(tmp_path).all()
    for approved_by in (None, "", "   "):
        with pytest.raises(ContractError) as exc:
            evaluate_revision(
                tmp_path,
                revision["revision_id"],
                RECIPE,
                approved_by=approved_by,
            )
        assert exc.value.field == "approved_by"
    assert EvaluationStore(tmp_path).all() == before_events
    assert RetrievalStore(tmp_path).candidates.all() == []
    assert RetrievalStore(tmp_path).decisions.latest  # attribute exists
    with pytest.raises(ContractError) as exc:
        evaluate_revision(
            tmp_path,
            revision["revision_id"],
            {**RECIPE, "shape_id": "bad"},
            approved_by="负责人",
        )
    assert exc.value.field == "recipe.shape_id"
    with pytest.raises(ContractError) as exc:
        evaluate_revision(
            tmp_path, "0" * 64, RECIPE, approved_by="负责人"
        )
    assert exc.value.code == "not_found"


def test_formal_evaluation_build_failure_is_preserved_and_retry_is_new_attempt(
    tmp_path: Path, monkeypatch
) -> None:
    _fixture, revision = _setup(tmp_path)
    calls: list[dict] = []

    def failing_build(root, candidate_id):
        calls.append({"candidate_id": candidate_id})
        return {
            "build_artifact_id": "c" * 64,
            "candidate_id": candidate_id,
            "impl_id": "e" * 64,
            "status": "failed",
            "reason": "nvcc compile failed",
            "build_mode": "source",
        }

    monkeypatch.setattr("warp_gauge.evaluations.build_candidate", failing_build)
    first = evaluate_revision(
        tmp_path,
        revision["revision_id"],
        RECIPE,
        approved_by="负责人",
        requested_by="operator",
        reason="first try",
    )
    assert first["status"] == "failed"
    assert first["stage"] == "build"
    assert first["reason"] == "nvcc compile failed"
    assert [item["status"] for item in first["history"]] == [
        "pending",
        "running",
        "failed",
    ]
    assert first["label_status"] == "pending"
    assert first["label_display"] == "待标注"
    assert first["visibility"] == "private"
    assert first["approved_by"] == "负责人"
    assert first["requested_by"] == "operator"
    assert first["approval_note"] == "first try"
    # Candidate + explicit human GateDecision were recorded with the human name.
    store = RetrievalStore(tmp_path)
    cards = store.candidates.all()
    assert len(cards) == 1
    assert cards[0]["extensions"]["revision_id"] == revision["revision_id"]
    decision = store.decisions.latest(cards[0]["candidate_id"])
    assert decision["decision"] == "approved"
    assert decision["decided_by"] == "负责人"
    assert decision["decision_id"] == first["gate_decision_id"]
    assert RecordStore(tmp_path).all() == []

    second = evaluate_revision(
        tmp_path,
        revision["revision_id"],
        RECIPE,
        approved_by="负责人",
    )
    assert second["evaluation_id"] != first["evaluation_id"]
    assert second["status"] == "failed"
    assert len(EvaluationStore(tmp_path).all()) == 2
    # Old evaluation remains unchanged in history.
    old = get_evaluation(tmp_path, first["evaluation_id"], include_private=True)
    assert old is not None
    assert old["status"] == "failed"
    assert len(old["history"]) == 3


def test_formal_evaluation_gate_failure_keeps_no_timing_record(
    tmp_path: Path, monkeypatch
) -> None:
    _fixture, revision = _setup(tmp_path)
    monkeypatch.setattr(
        "warp_gauge.evaluations.build_candidate",
        lambda root, candidate_id: {
            "build_artifact_id": "c" * 64,
            "candidate_id": candidate_id,
            "impl_id": "e" * 64,
            "status": "built",
            "reason": None,
            "build_mode": "source",
        },
    )
    monkeypatch.setattr(
        "warp_gauge.evaluations._run_build_artifact",
        lambda root, build_id, recipe: {
            "ok": False,
            "stage": "gate",
            "reason": "no adapter passed the correctness gate; no timing record written",
        },
    )
    result = evaluate_revision(
        tmp_path, revision["revision_id"], RECIPE, approved_by="负责人"
    )
    assert result["status"] == "failed"
    assert result["stage"] == "gate"
    assert "correctness gate" in result["reason"]
    assert result["run_id"] is None
    assert RecordStore(tmp_path).all() == []


def test_formal_evaluation_success_links_run_record_and_label_history(
    tmp_path: Path, monkeypatch
) -> None:
    _fixture, revision = _setup(tmp_path)
    revision_id = revision["revision_id"]

    def fake_build(root, candidate_id):
        return {
            "build_artifact_id": "c" * 64,
            "candidate_id": candidate_id,
            "impl_id": "e" * 64,
            "status": "built",
            "reason": None,
            "build_mode": "source",
        }

    created_run: dict[str, str] = {}

    def fake_run(root, build_id, recipe):
        run_id, record_hash = _fake_run_record(root, build_id, revision_id)
        created_run["run_id"] = run_id
        created_run["record_hash"] = record_hash
        return {
            "ok": True,
            "run_id": run_id,
            "record_hash": record_hash,
            "impl_id": "e" * 64,
            "gate_status": "passed",
            "metrics": {
                "median_ms": 0.01,
                "p95_ms": 0.02,
                "sample_count": 500,
                "round_count": 5,
            },
        }

    monkeypatch.setattr("warp_gauge.evaluations.build_candidate", fake_build)
    monkeypatch.setattr("warp_gauge.evaluations._run_build_artifact", fake_run)
    result = evaluate_revision(
        tmp_path, revision_id, RECIPE, approved_by="负责人", requested_by="负责人"
    )
    assert result["status"] == "succeeded"
    assert result["stage"] == "completed"
    assert result["gate_status"] == "passed"
    assert result["metrics"]["median_ms"] == 0.01
    assert result["run_id"] == created_run["run_id"]
    assert result["record_hash"] == created_run["record_hash"]
    assert result["lineage"] == {
        "revision_id": revision_id,
        "parent_revision_id": None,
        "baseline_impl_id": revision["impl_id"],
        "content_hash": revision["content_hash"],
        "source_tree_hash": revision["source_tree_hash"],
        "build_artifact_id": "c" * 64,
        "run_id": created_run["run_id"],
        "record_hash": created_run["record_hash"],
    }
    records = RecordStore(tmp_path).all()
    assert len(records) == 1
    assert records[0]["extensions"]["revision_id"] == revision_id
    assert records[0]["lineage"]["build_artifact_id"] == "c" * 64

    # Labels are append-only; latest label is derived and history retained.
    label1, created1 = create_label(
        tmp_path,
        result["evaluation_id"],
        label="positive_optimization",
        labeler="负责人",
        reason="更快且门禁通过",
        include_private=True,
    )
    assert created1 is True
    assert label1["label_display"] == "正优化"
    assert label1["labeler"] == "负责人"
    assert label1["run_id"] == created_run["run_id"]
    label2, created2 = create_label(
        tmp_path,
        result["evaluation_id"],
        label="no_optimization",
        labeler="负责人",
        reason="复核后无显著变化",
        include_private=True,
    )
    assert created2 is True
    assert label2["label_id"] != label1["label_id"]
    assert len(LabelStore(tmp_path).all()) == 2
    detail = get_evaluation(tmp_path, result["evaluation_id"], include_private=True)
    assert detail is not None
    assert detail["label_status"] == "labeled"
    assert detail["label_display"] == "无优化"
    assert detail["latest_label"]["label_id"] == label2["label_id"]
    assert [item["label"] for item in detail["labels"]] == [
        "positive_optimization",
        "no_optimization",
    ]

    for bad in (
        {"label": "nope", "labeler": "负责人", "reason": "x"},
        {"label": "abandoned", "labeler": "", "reason": "x"},
        {"label": "abandoned", "labeler": "负责人", "reason": ""},
    ):
        with pytest.raises(ContractError):
            create_label(
                tmp_path,
                result["evaluation_id"],
                include_private=True,
                **bad,
            )
    # Private evaluations are hidden without include_private.
    with pytest.raises(ContractError) as exc:
        create_label(
            tmp_path,
            result["evaluation_id"],
            label="abandoned",
            labeler="负责人",
            reason="private",
            include_private=False,
        )
    assert exc.value.code == "not_found"
    assert list_evaluations(tmp_path, include_private=False) == []
    assert len(list_evaluations(tmp_path, include_private=True)) == 1


def test_label_requires_succeeded_and_unknown_evaluation(tmp_path: Path, monkeypatch) -> None:
    _fixture, revision = _setup(tmp_path)
    monkeypatch.setattr(
        "warp_gauge.evaluations.build_candidate",
        lambda root, candidate_id: {
            "build_artifact_id": "c" * 64,
            "candidate_id": candidate_id,
            "impl_id": "e" * 64,
            "status": "failed",
            "reason": "compile failed",
            "build_mode": "source",
        },
    )
    failed = evaluate_revision(
        tmp_path, revision["revision_id"], RECIPE, approved_by="负责人"
    )
    with pytest.raises(ContractError) as exc:
        create_label(
            tmp_path,
            failed["evaluation_id"],
            label="abandoned",
            labeler="负责人",
            reason="failed",
            include_private=True,
        )
    assert exc.value.code == "invalid_state"
    with pytest.raises(ContractError) as exc:
        create_label(
            tmp_path,
            "0" * 64,
            label="abandoned",
            labeler="负责人",
            reason="missing",
            include_private=True,
        )
    assert exc.value.code == "not_found"


def test_evaluation_and_label_api(tmp_path: Path, monkeypatch) -> None:
    _fixture, revision = _setup(tmp_path)
    revision_id = revision["revision_id"]
    monkeypatch.setattr(
        "warp_gauge.evaluations.build_candidate",
        lambda root, candidate_id: {
            "build_artifact_id": "c" * 64,
            "candidate_id": candidate_id,
            "impl_id": "e" * 64,
            "status": "built",
            "reason": None,
            "build_mode": "source",
        },
    )

    def fake_run(root, build_id, recipe):
        run_id, record_hash = _fake_run_record(root, build_id, revision_id)
        return {
            "ok": True,
            "run_id": run_id,
            "record_hash": record_hash,
            "impl_id": "e" * 64,
            "gate_status": "passed",
            "metrics": {
                "median_ms": 0.01,
                "p95_ms": 0.02,
                "sample_count": 500,
                "round_count": 5,
            },
        }

    monkeypatch.setattr("warp_gauge.evaluations._run_build_artifact", fake_run)
    client = TestClient(create_app(tmp_path))
    # Missing explicit human approval -> 400.
    missing = client.post(
        f"/revisions/{revision_id}/evaluations?include_private=true",
        json={"recipe": RECIPE},
    )
    assert missing.status_code == 400
    # Private revision requires include_private.
    hidden = client.post(
        f"/revisions/{revision_id}/evaluations",
        json={"recipe": RECIPE, "approved_by": "负责人"},
    )
    assert hidden.status_code == 404
    response = client.post(
        f"/revisions/{revision_id}/evaluations?include_private=true",
        json={"recipe": RECIPE, "approved_by": "负责人"},
    )
    assert response.status_code == 200
    evaluation = response.json()
    assert evaluation["status"] == "succeeded"
    assert evaluation["label_status"] == "pending"
    evaluation_id = evaluation["evaluation_id"]

    assert client.get("/evaluations").json()["count"] == 0
    assert client.get(f"/evaluations/{evaluation_id}").status_code == 404
    listed = client.get("/evaluations?include_private=true").json()
    assert listed["count"] == 1
    assert (
        client.get(f"/evaluations/{evaluation_id}?include_private=true").json()[
            "evaluation_id"
        ]
        == evaluation_id
    )
    labels_before = client.get(
        f"/evaluations/{evaluation_id}/labels?include_private=true"
    ).json()
    assert labels_before["label_status"] == "pending"
    assert labels_before["label_display"] == "待标注"

    created = client.post(
        f"/evaluations/{evaluation_id}/labels?include_private=true",
        json={
            "label": "negative_optimization",
            "labeler": "负责人",
            "reason": "更慢了",
        },
    )
    assert created.status_code == 200
    assert created.json()["created"] is True
    assert created.json()["label"]["label_display"] == "负优化"
    labels_after = client.get(
        f"/evaluations/{evaluation_id}/labels?include_private=true"
    ).json()
    assert labels_after["label_display"] == "负优化"
    assert len(labels_after["labels"]) == 1
    bad = client.post(
        f"/evaluations/{evaluation_id}/labels?include_private=true",
        json={"label": "unknown", "labeler": "负责人", "reason": "x"},
    )
    assert bad.status_code == 400
    hidden_label = client.post(
        f"/evaluations/{evaluation_id}/labels",
        json={"label": "abandoned", "labeler": "负责人", "reason": "x"},
    )
    assert hidden_label.status_code == 404
