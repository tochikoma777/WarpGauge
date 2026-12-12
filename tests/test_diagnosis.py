import json
import math

import pytest

from warp_gauge.adapters import ADAPTERS
from warp_gauge.cli import main
from warp_gauge.correctness import SHAPES
from warp_gauge.diagnosis import (
    DiagnosticStore,
    build_report,
    capture_timeline,
    evaluate_rule_hits,
)
from warp_gauge.errors import ContractError
from warp_gauge.records import RecordStore, new_record

RUN_ID = "01a265a7-5157-72a1-9830-3b460943ceb9"


def test_rule_hits_are_recomputable_from_metrics():
    hits = evaluate_rule_hits(
        {
            "kernel_time_share": 0.8,
            "launch_overhead_ms_per_iteration": 0.02,
        }
    )
    by_id = {hit["rule_id"]: hit for hit in hits}
    assert by_id["kernel_time_share"]["status"] == "matched"
    assert by_id["launch_overhead"]["status"] == "matched"
    assert by_id["kernel_time_share"]["evidence_refs"] == [
        "metrics.kernel_time_share",
        "timeline.json",
    ]


def test_rule_hits_report_not_matched_and_not_evaluated():
    hits = evaluate_rule_hits(
        {
            "kernel_time_share": 0.99,
            "launch_overhead_ms_per_iteration": 0.001,
        }
    )
    assert {hit["status"] for hit in hits} == {"not_matched"}

    hits = evaluate_rule_hits({})
    assert {hit["status"] for hit in hits} == {"not_evaluated"}
    assert all(hit["evidence_refs"] == [] for hit in hits)


def test_build_report_is_content_addressed():
    report = build_report(
        run_id=RUN_ID,
        tool="cuda_events",
        version="2.11.0",
        window_filter={"kind": "post_warmup", "iterations": 10},
        metrics={"kernel_time_share": 0.8, "launch_overhead_ms_per_iteration": 0.02},
        status="available",
        reason=None,
    )
    assert report["diag_id"] == report["diag_id"].lower()
    assert len(report["diag_id"]) == 64
    assert report["status"] == "available"
    assert report["reason"] is None
    assert report["attribution"]["summary"]

    report["attribution"]["summary"] = "changed"
    with pytest.raises(ContractError):
        from warp_gauge.auxiliary import validate_diagnostic_report

        validate_diagnostic_report(report)


def test_unavailable_report_carries_reason_and_no_rule_hits():
    report = build_report(
        run_id=RUN_ID,
        tool="ncu",
        version="not_installed",
        window_filter={"kind": "not_run"},
        metrics={"tool_available": False},
        status="not_available",
        reason="ncu not found on PATH",
    )
    assert report["rule_hits"] == []
    assert report["reason"] == "ncu not found on PATH"
    assert "ncu not found" in report["attribution"]["summary"]


def test_diagnostic_store_is_append_only(tmp_path):
    report = build_report(
        run_id=RUN_ID,
        tool="cuda_events",
        version="2.11.0",
        window_filter={"kind": "post_warmup", "iterations": 1},
        metrics={"kernel_time_share": 0.8, "launch_overhead_ms_per_iteration": 0.02},
        status="available",
        reason=None,
    )
    store = DiagnosticStore(tmp_path)
    first, created = store.append(report)
    assert created is True
    second, created = store.append(report)
    assert created is False
    assert second == first
    assert store.get(report["diag_id"]) == first


def test_capture_timeline_records_events():
    torch = pytest.importorskip("torch")
    if not torch.cuda.is_available():
        pytest.skip("CUDA unavailable")
    shape = next(item for item in SHAPES if item["shape_id"] == "mha_min")
    capture = capture_timeline(
        lambda q, k, v, *, causal, scale: torch.nn.functional.scaled_dot_product_attention(
            q, k, v, is_causal=causal, scale=scale
        ),
        shape=shape,
        dtype="fp32",
        seed=0,
        distribution="normal",
        iterations=5,
        warmup=1,
    )
    assert capture["tool"] == "cuda_events"
    assert len(capture["samples"]) == 5
    assert capture["metrics"]["iteration_count"] == 5
    assert math.isfinite(capture["metrics"]["kernel_ms_total"])
    assert capture["metrics"]["kernel_time_share"] is not None


def test_failed_diagnose_keeps_run_record_and_no_report(tmp_path, monkeypatch):
    parent = new_record(
        impl_id="a" * 64,
        run_class="timing",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=0,
        adapter_version=ADAPTERS[0]["adapter_version"],
        status="succeeded",
        raw_artifacts=[
            {
                "artifact_id": "1" * 64,
                "relative_path": "runs/parent/samples.json",
                "size_bytes": 1,
                "media_type": "application/json",
            }
        ],
        samples=[{"iteration": 0, "elapsed_ms": 0.1}],
        error_summary=None,
        lineage={
            "source_commit": None,
            "build_artifact_id": None,
            "reference_id": "2" * 64,
            "correctness_report_id": "3" * 64,
            "parent_record_hashes": [],
        },
        extensions={
            "visibility": "private",
            "component": "attention",
            "dtype": "fp32",
            "shape_id": "mha_base",
            "distribution": "normal",
        },
    )
    RecordStore(tmp_path).append(parent)
    recipe = tmp_path / "recipe.json"
    recipe.write_text(
        json.dumps(
            {
                "component": "attention",
                "shape_id": "mha_base",
                "dtype": "fp32",
                "seed": 0,
                "distribution": "normal",
            }
        ),
        encoding="utf-8",
    )

    def fail(*args, **kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr("warp_gauge.cli.capture_timeline", fail)
    code = main(
        [
            "diagnose",
            "--recipe",
            str(recipe),
            "--data",
            str(tmp_path),
            "--parent-run",
            parent["run_id"],
            "--tool",
            "cuda_events",
            "--iterations",
            "1",
            "--warmup",
            "0",
        ]
    )
    assert code == 2
    failed = [
        record
        for record in RecordStore(tmp_path).all()
        if record["run_class"] == "timeline"
    ]
    assert len(failed) == 1
    assert failed[0]["status"] == "failed"
    assert failed[0]["error_summary"]["code"] == "timeline_failed"
    assert failed[0]["samples"] == []
    assert DiagnosticStore(tmp_path).all() == []
