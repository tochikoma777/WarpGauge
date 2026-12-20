from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from warp_gauge.api import create_app
from warp_gauge.previews import PreviewStore, run_preview
from warp_gauge.revisions import RevisionStore

from test_revisions import _create, make_fixture


def _revision(tmp_path: Path) -> tuple[dict, dict]:
    fixture = make_fixture(tmp_path)
    store = RevisionStore(tmp_path)
    record, _ = _create(store, fixture["impl_id"], "// preview edit\n")
    return fixture, record


def test_preview_is_non_formal_and_never_writes_formal_store(
    tmp_path: Path, monkeypatch
) -> None:
    _fixture, record = _revision(tmp_path)
    calls: list[dict] = []

    def fake_worker(*, sandbox_dir, sandbox_root, request, timeout):
        calls.append({"sandbox_dir": sandbox_dir, "request": request, "timeout": timeout})
        sandbox_dir.joinpath("worker.log").write_text("log", encoding="utf-8")
        return {
            "status": "succeeded",
            "reason": None,
            "gate_status": "passed",
            "build_status": "built",
            "metrics": {
                "median_ms": 0.01,
                "p95_ms": 0.02,
                "sample_count": 500,
                "round_count": 5,
            },
            "log": f"compiled in {sandbox_dir} then cleaned",
        }

    monkeypatch.setattr("warp_gauge.previews._run_preview_worker", fake_worker)
    recipe = {
        "component": "activation",
        "shape_id": "act_1d_odd",
        "dtype": "fp32",
        "seed": 0,
        "distribution": "normal",
    }
    preview = run_preview(tmp_path, record, recipe, requested_by="负责人", timeout_seconds=20)
    assert preview["status"] == "succeeded"
    assert preview["formal"] is False
    assert preview["non_formal"] is True
    assert preview["not_recorded"] is True
    assert preview["recorded"] is False
    assert preview["writes_formal_records"] is False
    assert preview["metrics"]["median_ms"] == 0.01
    assert preview["sandbox"]["isolated_process"] is True
    assert "<sandbox>" in preview["log_excerpt"]
    assert str(calls[0]["sandbox_dir"]) not in preview["log_excerpt"]
    assert calls[0]["timeout"] == 20
    request = calls[0]["request"]
    assert request["candidate_payload"]["extensions"]["revision_id"] == record["revision_id"]
    assert request["candidate_payload"]["extensions"]["local_cuda"]["source_dir"].startswith(
        str(calls[0]["sandbox_dir"])
    )
    # Temporary sandbox directory is removed after the run.
    assert not calls[0]["sandbox_dir"].exists()
    # Formal stores were not touched by preview.
    assert not (tmp_path / "records.jsonl").exists()
    assert not (tmp_path / "runs").exists()
    assert not (tmp_path / "previews").exists()
    assert not (tmp_path / "builds.jsonl").exists()
    assert not (tmp_path / "candidates.jsonl").exists()
    stored = PreviewStore(tmp_path).all()
    assert len(stored) == 1
    assert stored[0]["preview_id"] == preview["preview_id"]


def test_preview_preserves_failure_and_timeout_reasons(tmp_path: Path, monkeypatch) -> None:
    _fixture, record = _revision(tmp_path)
    recipe = {
        "component": "activation",
        "shape_id": "act_1d_odd",
        "dtype": "fp32",
        "seed": 0,
        "distribution": "normal",
    }
    monkeypatch.setattr(
        "warp_gauge.previews._run_preview_worker",
        lambda **kwargs: {
            "status": "failed",
            "reason": "correctness gate failed",
            "log": "gate failure detail",
            "build_status": "built",
        },
    )
    failed = run_preview(tmp_path, record, recipe)
    assert failed["status"] == "failed"
    assert failed["reason"] == "correctness gate failed"
    assert failed["log_excerpt"] == "gate failure detail"

    monkeypatch.setattr(
        "warp_gauge.previews._run_preview_worker",
        lambda **kwargs: {
            "status": "timeout",
            "reason": "预览沙箱超时（5 秒）",
            "log": "",
            "build_status": None,
        },
    )
    timed_out = run_preview(tmp_path, record, recipe, timeout_seconds=5)
    assert timed_out["status"] == "timeout"
    assert "超时" in timed_out["reason"]
    assert not (tmp_path / "records.jsonl").exists()


def test_preview_rejects_invalid_recipe_and_timeout(tmp_path: Path) -> None:
    from warp_gauge.errors import ContractError

    _fixture, record = _revision(tmp_path)
    base = {
        "component": "activation",
        "shape_id": "act_1d_odd",
        "dtype": "fp32",
        "seed": 0,
        "distribution": "normal",
    }
    try:
        run_preview(tmp_path, record, {**base, "component": "gemm"})
        raise AssertionError("expected ContractError")
    except ContractError as exc:
        assert exc.field == "recipe.component"
    for bad, field in (
        ({**base, "shape_id": "nope"}, "recipe.shape_id"),
        ({**base, "dtype": "int8"}, "recipe.dtype"),
        ({**base, "seed": -1}, "recipe.seed"),
        ({**base, "distribution": "nope"}, "recipe.distribution"),
    ):
        try:
            run_preview(tmp_path, record, bad)
            raise AssertionError("expected ContractError")
        except ContractError as exc:
            assert exc.field == field
    try:
        run_preview(tmp_path, record, base, timeout_seconds=0)
        raise AssertionError("expected ContractError")
    except ContractError as exc:
        assert exc.field == "timeout_seconds"


def test_preview_real_worker_without_toolchain_is_non_formal_and_cleans_sandbox(
    tmp_path: Path,
) -> None:
    _fixture, record = _revision(tmp_path)
    recipe = {
        "component": "activation",
        "shape_id": "act_1d_odd",
        "dtype": "fp32",
        "seed": 0,
        "distribution": "normal",
    }
    preview = run_preview(tmp_path, record, recipe, timeout_seconds=30)
    assert preview["status"] in {"not_available", "failed", "timeout"}
    assert preview["formal"] is False
    assert preview["reason"]
    assert str(tmp_path) not in (preview["reason"] or "")
    assert not (tmp_path / "records.jsonl").exists()
    assert not (tmp_path / "runs").exists()


def test_preview_api_visibility_and_filters(tmp_path: Path, monkeypatch) -> None:
    fixture, record = _revision(tmp_path)
    recipe = {
        "component": "activation",
        "shape_id": "act_1d_odd",
        "dtype": "fp32",
        "seed": 0,
        "distribution": "normal",
    }
    monkeypatch.setattr(
        "warp_gauge.previews._run_preview_worker",
        lambda **kwargs: {
            "status": "succeeded",
            "reason": None,
            "gate_status": "passed",
            "build_status": "built",
            "metrics": {
                "median_ms": 0.01,
                "p95_ms": 0.02,
                "sample_count": 500,
                "round_count": 5,
            },
            "log": "",
        },
    )
    client = TestClient(create_app(tmp_path))
    revision_id = record["revision_id"]
    hidden = client.post(
        f"/revisions/{revision_id}/preview",
        json={"recipe": recipe},
    )
    assert hidden.status_code == 404
    response = client.post(
        f"/revisions/{revision_id}/preview?include_private=true",
        json={"recipe": recipe, "requested_by": "负责人"},
    )
    assert response.status_code == 200
    preview = response.json()
    assert preview["status"] == "succeeded"
    assert preview["formal"] is False
    preview_id = preview["preview_id"]

    assert client.get("/previews").json()["count"] == 0
    assert len(client.get("/previews?include_private=true").json()["previews"]) == 1
    assert client.get(f"/previews/{preview_id}").status_code == 404
    assert client.get(f"/previews/{preview_id}?include_private=true").status_code == 200
    assert (
        client.get(
            f"/previews?revision_id={revision_id}&include_private=true"
        ).json()["count"]
        == 1
    )
    invalid = client.post(
        f"/revisions/{revision_id}/preview?include_private=true",
        json={"recipe": {**recipe, "shape_id": "bad"}},
    )
    assert invalid.status_code == 400
