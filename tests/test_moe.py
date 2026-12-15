import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import triton_moe_invoke  # noqa: E402
from warp_gauge.charts import build_charts  # noqa: E402
from warp_gauge.components import get_component, shape_matrix_id  # noqa: E402
from warp_gauge.correctness import evaluate_dtype, validate_report  # noqa: E402
from warp_gauge.measure import protocol_for  # noqa: E402

SPEC = get_component("moe")


def run_gate(candidate, dtype="fp32", shapes=None, distributions=None):
    return evaluate_dtype(
        impl_id="a" * 64,
        dtype=dtype,
        candidate=candidate,
        seed=0,
        shapes=shapes or SPEC.shapes[:2],
        distributions=distributions or ["normal", "boundary_values"],
        reference=SPEC.reference,
        inputs=SPEC.generate,
        call_kwargs=SPEC.call_kwargs,
        tolerances=SPEC.tolerances,
        input_names=SPEC.input_names,
        component="moe",
        reference_name=SPEC.reference_id,
        shape_matrix_id_value=shape_matrix_id("moe", 0),
        tolerance_scope=SPEC.tolerance_scope,
    )


def test_moe_matrix_and_protocol_are_independent():
    assert [shape["shape_id"] for shape in SPEC.shapes] == [
        "moe_min",
        "moe_odd",
        "moe_base",
        "moe_wide",
        "moe_large",
    ]
    params = [
        (shape["T"], shape["H"], shape["E"], shape["k"]) for shape in SPEC.shapes
    ]
    assert params == [
        (2, 16, 2, 1),
        (17, 48, 4, 1),
        (128, 512, 8, 2),
        (64, 1024, 16, 2),
        (256, 768, 8, 2),
    ]
    assert SPEC.input_names == ("x", "router_weight", "expert_weights")
    assert SPEC.tolerance_scope == "matrix"
    protocol = protocol_for("moe")
    assert protocol["protocol_version"] == "moe_warm_v1"
    assert protocol["warmup_iterations"] == 25
    assert protocol["sample_iterations"] == 100
    assert protocol["round_count"] == 5


def test_reference_moe_tie_break_uses_lowest_expert_index():
    x = torch.tensor([[1.0, 0.0]], dtype=torch.float32)
    router_weight = torch.zeros((2, 3), dtype=torch.float32)
    expert_weights = torch.zeros((3, 2, 2), dtype=torch.float32)
    for index in range(3):
        expert_weights[index, 0, 0] = float(index + 1)
    top1 = SPEC.reference(x, router_weight, expert_weights, k=1)
    assert torch.allclose(top1, torch.tensor([[1.0, 0.0]]))
    top2 = SPEC.reference(x, router_weight, expert_weights, k=2)
    assert torch.allclose(top2, torch.tensor([[1.5, 0.0]]))


def test_reference_moe_passes_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(SPEC.reference, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_moe_deliberate_zeros_nan_and_ignored_routing_fail():
    def zeros(x, router_weight, expert_weights, *, k=1):
        return torch.zeros_like(x)

    def bad(x, router_weight, expert_weights, *, k=1):
        return torch.full_like(x, float("nan"))

    def average_all(x, router_weight, expert_weights, *, k=1):
        projections = [
            torch.mm(x.float(), expert_weights[index].float())
            for index in range(expert_weights.shape[0])
        ]
        return (sum(projections) / len(projections)).to(x.dtype)

    for candidate in (zeros, bad, average_all):
        report = run_gate(
            candidate,
            shapes=[SPEC.shapes[0]],
            distributions=["normal"],
        )
        validate_report(report)
        assert report["status"] == "failed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_moe_passes_small_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(triton_moe_invoke, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_moe_charts_and_api_filter_by_component(tmp_path):
    from fastapi.testclient import TestClient

    from warp_gauge.api import create_app
    from warp_gauge.records import RecordStore, new_record

    samples = [
        {"iteration": i, "elapsed_ms": 0.05 + r * 0.001, "round": r}
        for r in range(5)
        for i in range(2)
    ]
    record = new_record(
        impl_id="a" * 64,
        run_class="timing",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=0,
        adapter_version="triton_moe@1",
        status="succeeded",
        raw_artifacts=[
            {
                "artifact_id": "1" * 64,
                "relative_path": "samples/run.json",
                "size_bytes": 1,
                "media_type": "application/json",
            }
        ],
        samples=samples,
        error_summary=None,
        lineage={
            "source_commit": None,
            "build_artifact_id": None,
            "reference_id": "2" * 64,
            "correctness_report_id": "3" * 64,
            "parent_record_hashes": [],
        },
        extensions={
            "visibility": "public",
            "dtype": "fp32",
            "shape_id": "moe_base",
            "component": "moe",
            "gate_status": "passed",
        },
        started_at="2026-12-15T10:00:00.000Z",
    )
    RecordStore(tmp_path).append(record)
    charts = build_charts([record], None, include_private=True, component="moe")
    assert {chart["component"] for chart in charts} == {"moe"}
    assert any(chart["source_record_hashes"] for chart in charts)
    gemm_charts = build_charts(
        [record], None, include_private=True, component="gemm"
    )
    assert all(chart["source_record_hashes"] == [] for chart in gemm_charts)

    client = TestClient(create_app(tmp_path))
    payload = client.get("/charts?component=moe&include_private=true").json()
    assert {chart["component"] for chart in payload["charts"]} == {"moe"}
