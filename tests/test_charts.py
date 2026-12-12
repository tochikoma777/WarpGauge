import pytest

from warp_gauge.charts import (
    CHART_TYPES,
    build_charts,
    validate_chart_spec,
)
from warp_gauge.records import new_record

PUBLIC_IMPL = "a" * 64
PRIVATE_IMPL = "b" * 64


def make_record(
    *,
    impl_id: str,
    adapter_version: str,
    visibility: str,
    shape_id: str = "mha_base",
    status: str = "succeeded",
    started_at: str = "2026-12-11T10:00:00.000Z",
    elapsed: float = 1.0,
) -> dict:
    succeeded = status == "succeeded"
    samples = (
        [
            {"iteration": i, "elapsed_ms": elapsed + r * 0.1 + i * 0.01, "round": r}
            for r in range(5)
            for i in range(3)
        ]
        if succeeded
        else []
    )
    return new_record(
        impl_id=impl_id,
        run_class="timing",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=0,
        adapter_version=adapter_version,
        status=status,
        raw_artifacts=(
            [
                {
                    "artifact_id": "1" * 64,
                    "relative_path": "samples/run.json",
                    "size_bytes": 1,
                    "media_type": "application/json",
                }
            ]
            if succeeded
            else []
        ),
        samples=samples,
        error_summary=(
            None
            if succeeded
            else {"stage": "measure", "code": "oom", "message": "out of memory"}
        ),
        lineage={
            "source_commit": None,
            "build_artifact_id": None,
            "reference_id": "2" * 64,
            "correctness_report_id": "3" * 64,
            "parent_record_hashes": [],
        },
        extensions={
            "visibility": visibility,
            "dtype": "fp32",
            "shape_id": shape_id,
            "component": "attention",
            "gate_status": "passed" if succeeded else "failed",
        },
        started_at=started_at,
    )


@pytest.fixture
def records() -> list[dict]:
    return [
        make_record(
            impl_id=PUBLIC_IMPL,
            adapter_version="sdpa@1",
            visibility="public",
            elapsed=1.0,
        ),
        make_record(
            impl_id=PRIVATE_IMPL,
            adapter_version="triton@1",
            visibility="private",
            elapsed=0.5,
        ),
        make_record(
            impl_id=PUBLIC_IMPL,
            adapter_version="sdpa@1",
            visibility="public",
            shape_id="mha_causal",
            status="failed",
        ),
    ]


def test_builds_all_chart_types_with_valid_ids(records):
    charts = build_charts(records, None, include_private=True)
    assert [chart["chart_type"] for chart in charts] == [
        "pareto",
        "comparison",
        "heatmap",
        "stability",
        "lineage",
        "roofline",
    ]
    assert {chart["chart_type"] for chart in charts} == CHART_TYPES
    for chart in charts:
        validate_chart_spec(chart)
        assert chart["watermark"]["environment"]
    assert [chart["chart_id"] for chart in build_charts(records, None, include_private=True)] == [
        chart["chart_id"] for chart in charts
    ]


def test_pareto_contains_failure_rate_and_correctness(records):
    charts = build_charts(records, None, include_private=True)
    pareto = charts[0]
    points = {point["impl_id"]: point for point in pareto["data"]["points"]}
    assert set(points) == {PUBLIC_IMPL, PRIVATE_IMPL}
    assert points[PUBLIC_IMPL]["correctness"] == "passed"
    assert points[PUBLIC_IMPL]["failure_rate"] == {
        "total": 2,
        "failed": 1,
        "rate": 0.5,
    }
    assert len(pareto["failure_points"]) == 1


def test_heatmap_marks_failed_cells(records):
    charts = build_charts(records, None, include_private=True)
    heatmap = charts[2]
    cells = {
        (cell["shape_id"], cell["dtype"]): cell for cell in heatmap["data"]["cells"]
    }
    assert cells[("mha_base", "fp32")]["status"] == "available"
    assert cells[("mha_causal", "fp32")]["status"] == "failed"
    assert "out of memory" in cells[("mha_causal", "fp32")]["reason"]


def test_stability_stays_insufficient_for_one_session(records):
    charts = build_charts(records, None, include_private=True)
    stability = charts[3]
    assert stability["status"] == "insufficient"
    assert stability["data"]["stability"]["session_count"] == 1
    assert stability["data"]["stability"]["rank_reversal_rate"] is None


def test_lineage_links_records_to_views(records):
    charts = build_charts(records, None, include_private=True)
    lineage = charts[4]
    assert len(lineage["data"]["entries"]) == 3
    for entry in lineage["data"]["entries"]:
        assert entry["view_id"]
        assert entry["record_hash"] in lineage["source_record_hashes"]


def test_roofline_is_not_available_without_peak_bandwidth(records):
    charts = build_charts(
        records,
        {"gpu": "test", "env_id": "env", "peak_bandwidth": None, "unavailable_reasons": {}},
        include_private=True,
    )
    roofline = charts[5]
    assert roofline["status"] == "not_available"
    assert roofline["reason"]
    assert roofline["data"]["peak_bandwidth"] is None


def test_private_records_are_excluded_from_public_charts(records):
    private_hashes = {
        record["record_hash"]
        for record in records
        if record["impl_id"] == PRIVATE_IMPL
    }
    charts = build_charts(records, None, include_private=False)
    for chart in charts:
        assert not (private_hashes & set(chart["source_record_hashes"]))
        assert all(
            point["impl_id"] != PRIVATE_IMPL for point in chart["failure_points"]
        )
    pareto = charts[0]
    assert {point["impl_id"] for point in pareto["data"]["points"]} == {PUBLIC_IMPL}
