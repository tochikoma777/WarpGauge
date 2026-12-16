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


# L8 Nsight parsing / capture tests.

NSYS_STATS_SAMPLE = """
[4/6] Executing 'cuda_gpu_kern_sum' stats report

 Time (%)  Total Time (ns)  Instances  Avg (ns)  Med (ns)  Min (ns)  Max (ns)  StdDev (ns)  Name
 --------  ---------------  ---------  --------  --------  --------  --------  -----------  -----------------------
     96.8           333677          6   55612.8   52868.5     52348     69821       6967.4  _attention_fwd
      3.2            11024          3    3674.7    2981.0      2947      5096       1231.0  distribution_kernel

[5/6] Executing 'cuda_gpu_mem_time_sum' stats report
"""

NCU_CSV_SAMPLE = '''==PROF== Connected to process 1 (python)
"ID","Process ID","Process Name","Host Name","Kernel Name","Context","Stream","Block Size","Grid Size","Device","CC","Section Name","Metric Name","Metric Unit","Metric Value","Rule Name","Rule Type","Rule Description","Estimated Speedup Type","Estimated Speedup"
"0","1","python","host","_attention_fwd","1","7","(128, 1, 1)","(2, 8, 2)","0","12.0","GPU Speed Of Light Throughput","Duration","ns","121984",
"0","1","python","host","_attention_fwd","1","7","(128, 1, 1)","(2, 8, 2)","0","12.0","GPU Speed Of Light Throughput","Memory Throughput","%","25.33",
"0","1","python","host","_attention_fwd","1","7","(128, 1, 1)","(2, 8, 2)","0","12.0","GPU Speed Of Light Throughput","Compute (SM) Throughput","%","14.60",
"0","1","python","host","_attention_fwd","1","7","(128, 1, 1)","(2, 8, 2)","0","12.0","Occupancy","Achieved Occupancy","%","8.33",
"0","1","python","host","_attention_fwd","1","7","(128, 1, 1)","(2, 8, 2)","0","12.0","Launch Statistics","Registers Per Thread","register/thread","255",
"0","1","python","host","_attention_fwd","1","7","(128, 1, 1)","(2, 8, 2)","0","12.0","Launch Statistics","Dynamic Shared Memory Per Block","byte/block","65536",
'''


def test_parse_nsight_stats_extracts_kernel_rows():
    from warp_gauge.diagnosis import parse_nsight_stats

    parsed = parse_nsight_stats(NSYS_STATS_SAMPLE)
    assert parsed["kernel_count"] == 9
    assert parsed["dominant_kernel"] == "_attention_fwd"
    assert parsed["kernel_ms_total"] == pytest.approx(0.344701)
    assert parsed["kernel_ms_median"] == pytest.approx(0.052868)
    assert len(parsed["kernels"]) == 2


def test_parse_ncu_csv_extracts_metrics():
    from warp_gauge.diagnosis import parse_ncu_csv

    parsed = parse_ncu_csv(NCU_CSV_SAMPLE)
    metrics = parsed["metrics"]
    assert metrics["kernel_name"] == "_attention_fwd"
    assert metrics["duration_ms"] == pytest.approx(0.121984)
    assert metrics["memory_throughput_pct"] == pytest.approx(25.33)
    assert metrics["compute_sm_throughput_pct"] == pytest.approx(14.6)
    assert metrics["achieved_occupancy_pct"] == pytest.approx(8.33)
    assert metrics["registers_per_thread"] == pytest.approx(255.0)
    assert metrics["dynamic_shared_memory_bytes"] == pytest.approx(65536.0)


def test_ncu_rule_hits_are_added_without_breaking_timeline_rules():
    hits = evaluate_rule_hits(
        {
            "compute_sm_throughput_pct": 14.6,
            "memory_throughput_pct": 25.3,
            "achieved_occupancy_pct": 8.33,
        }
    )
    by_id = {hit["rule_id"]: hit for hit in hits}
    assert by_id["sm_throughput"]["status"] == "matched"
    assert by_id["memory_throughput"]["status"] == "matched"
    assert by_id["achieved_occupancy"]["status"] == "matched"
    assert by_id["kernel_time_share"]["status"] == "not_evaluated"


def test_capture_nsight_reports_permission_failure(tmp_path, monkeypatch):
    from types import SimpleNamespace

    from warp_gauge.diagnosis import capture_nsight

    monkeypatch.setattr("warp_gauge.diagnosis.probe_tool", lambda tool: ("ncu ver", None))
    monkeypatch.setattr(
        "warp_gauge.diagnosis._resolve_executable", lambda tool: "/bin/fake-ncu"
    )
    monkeypatch.setattr(
        "warp_gauge.diagnosis.subprocess.run",
        lambda *args, **kwargs: SimpleNamespace(
            returncode=1, stdout="", stderr="==ERROR== ERR_NVGPUCTRPERM"
        ),
    )
    capture = capture_nsight(
        "ncu",
        adapter_version="triton_attention_fwd@1",
        component="attention",
        shape={"shape_id": "mha_min"},
        dtype="fp32",
        seed=0,
        distribution="normal",
        iterations=1,
        warmup=0,
        work_dir=tmp_path,
    )
    assert capture["available"] is False
    assert "counter permissions denied" in capture["reason"]
    assert capture["metrics"]["counter_permissions"] == "denied"


def test_capture_nsight_reports_timeout_and_missing_tool(tmp_path, monkeypatch):
    import subprocess

    from warp_gauge.diagnosis import capture_nsight

    monkeypatch.setattr("warp_gauge.diagnosis.probe_tool", lambda tool: ("nsys ver", None))
    monkeypatch.setattr(
        "warp_gauge.diagnosis._resolve_executable", lambda tool: "/bin/fake-nsys"
    )

    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired(cmd="nsys", timeout=1)

    monkeypatch.setattr("warp_gauge.diagnosis.subprocess.run", timeout)
    capture = capture_nsight(
        "nsys",
        adapter_version="triton_attention_fwd@1",
        component="attention",
        shape={"shape_id": "mha_min"},
        dtype="fp32",
        seed=0,
        distribution="normal",
        iterations=1,
        warmup=0,
        work_dir=tmp_path,
        timeout=1,
    )
    assert capture["available"] is False
    assert "timed out" in capture["reason"]

    monkeypatch.setattr(
        "warp_gauge.diagnosis.probe_tool",
        lambda tool: (None, "nsys not found on PATH"),
    )
    missing = capture_nsight(
        "nsys",
        adapter_version="triton_attention_fwd@1",
        component="attention",
        shape={"shape_id": "mha_min"},
        dtype="fp32",
        seed=0,
        distribution="normal",
        iterations=1,
        warmup=0,
        work_dir=tmp_path,
    )
    assert missing["available"] is False
    assert missing["reason"] == "nsys not found on PATH"


def _parent_timing_record(tmp_path):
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
    return parent, recipe


def test_diagnose_nsys_mocked_capture_writes_report_and_rule_hits(tmp_path, monkeypatch):
    parent, recipe = _parent_timing_record(tmp_path)
    capture = {
        "available": True,
        "version": "NVIDIA Nsight Systems version 2026.6.1",
        "reason": None,
        "metrics": {
            "tool_available": True,
            "dominant_kernel": "_attention_fwd",
            "kernel_count": 6,
            "kernel_ms_total": 0.32,
            "kernel_ms_median": 0.052,
            "kernel_time_share": 0.8,
            "launch_overhead_ms_per_iteration": 0.02,
            "launch_overhead_ratio": 0.2,
            "window_ms": 0.4,
            "iterations": 100,
            "warmup_iterations": 25,
        },
        "window_filter": {
            "kind": "post_warmup",
            "tool": "nsys",
            "trace": "cuda",
            "warmup_iterations": 25,
            "iteration_start": 0,
            "iteration_end": 99,
        },
        "samples": [{"iteration": 0, "kernel_ms": 0.052}],
        "artifact_path": "timeline.json",
        "artifact": {"tool": "nsys", "kernels": []},
        "raw_output": "stats output",
    }
    monkeypatch.setattr("warp_gauge.cli.capture_nsight", lambda *a, **k: capture)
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
            "nsys",
        ]
    )
    assert code == 0
    reports = DiagnosticStore(tmp_path).all()
    assert len(reports) == 1
    report = reports[0]
    assert report["status"] == "available"
    assert report["tool"] == "nsys"
    assert {hit["rule_id"] for hit in report["rule_hits"]} == {
        "kernel_time_share",
        "launch_overhead",
    }
    records = [r for r in RecordStore(tmp_path).all() if r["run_class"] == "timeline"]
    assert len(records) == 1
    assert records[0]["status"] == "succeeded"
    assert (tmp_path / "runs" / records[0]["run_id"] / "timeline.json").exists()


def test_diagnose_ncu_unavailable_keeps_reason_and_record(tmp_path, monkeypatch):
    parent, recipe = _parent_timing_record(tmp_path)
    capture = {
        "available": False,
        "version": "ncu ver",
        "reason": "ncu counter permissions denied (ERR_NVGPUCTRPERM)",
        "metrics": {"tool_available": True, "counter_permissions": "denied"},
        "raw_output": "ERR_NVGPUCTRPERM",
    }
    monkeypatch.setattr("warp_gauge.cli.capture_nsight", lambda *a, **k: capture)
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
            "ncu",
        ]
    )
    assert code == 0
    reports = DiagnosticStore(tmp_path).all()
    assert len(reports) == 1
    assert reports[0]["status"] == "not_available"
    assert "counter permissions" in reports[0]["reason"]
    records = [r for r in RecordStore(tmp_path).all() if r["run_class"] == "profiling"]
    assert len(records) == 1
    assert records[0]["status"] == "failed"
    assert records[0]["error_summary"]["code"] == "diagnostic_capture_failed"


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
