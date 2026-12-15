import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import triton_quant_gemm_invoke  # noqa: E402
from warp_gauge.charts import build_charts  # noqa: E402
from warp_gauge.components import get_component, shape_matrix_id  # noqa: E402
from warp_gauge.correctness import evaluate_dtype, validate_report  # noqa: E402
from warp_gauge.measure import protocol_for  # noqa: E402

SPEC = get_component("quantization")


def run_gate(candidate, dtype="fp32", shapes=None, distributions=None):
    return evaluate_dtype(
        impl_id="a" * 64,
        dtype=dtype,
        candidate=candidate,
        seed=0,
        shapes=shapes or SPEC.shapes[:2],
        distributions=distributions or ["normal", "negative"],
        reference=SPEC.reference,
        inputs=SPEC.generate,
        call_kwargs=SPEC.call_kwargs,
        tolerances=SPEC.tolerances,
        input_names=SPEC.input_names,
        component="quantization",
        reference_name=SPEC.reference_id,
        shape_matrix_id_value=shape_matrix_id("quantization", 0),
        tolerance_scope=SPEC.tolerance_scope,
    )


def test_quantization_matrix_and_protocol_are_independent():
    assert [shape["shape_id"] for shape in SPEC.shapes] == [
        "quant_min",
        "quant_odd",
        "quant_base",
        "quant_wide",
        "quant_large",
    ]
    dims = [(shape["M"], shape["N"], shape["K"]) for shape in SPEC.shapes]
    assert dims == [
        (3, 4, 6),
        (15, 21, 27),
        (320, 448, 384),
        (192, 1536, 576),
        (640, 896, 448),
    ]
    assert SPEC.input_names == ("a", "b")
    assert SPEC.tolerance_scope == "matrix"
    protocol = protocol_for("quantization")
    assert protocol["protocol_version"] == "quant_gemm_warm_v1"
    assert protocol["warmup_iterations"] == 25
    assert protocol["sample_iterations"] == 100
    assert protocol["round_count"] == 5


def test_reference_uses_quantization_math_not_plain_fp32_gemm():
    a = torch.tensor([[1.0, 2.0]], dtype=torch.float32)
    b = torch.tensor([[1.0], [0.0]], dtype=torch.float32)
    out = SPEC.reference(a, b)
    expected = torch.tensor([[64.0 * (2.0 / 127.0)]], dtype=torch.float32)
    assert torch.allclose(out, expected, atol=1e-6)
    plain = torch.mm(a, b)
    assert not torch.allclose(out, plain, atol=1e-4)


def test_reference_quant_gemm_passes_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(SPEC.reference, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_quantization_deliberate_zeros_nan_and_unquantized_fail():
    def zeros(a, b):
        return torch.zeros((a.shape[0], b.shape[1]), device=a.device, dtype=a.dtype)

    def bad(a, b):
        return torch.full(
            (a.shape[0], b.shape[1]), float("nan"), device=a.device, dtype=a.dtype
        )

    def unquantized(a, b):
        previous = torch.backends.cuda.matmul.allow_tf32
        torch.backends.cuda.matmul.allow_tf32 = False
        try:
            return torch.mm(a.float(), b.float()).to(a.dtype)
        finally:
            torch.backends.cuda.matmul.allow_tf32 = previous

    for candidate in (zeros, bad, unquantized):
        report = run_gate(candidate)
        validate_report(report)
        assert report["status"] == "failed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_quant_gemm_passes_small_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(triton_quant_gemm_invoke, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_quantization_charts_and_api_filter_by_component(tmp_path):
    from fastapi.testclient import TestClient

    from warp_gauge.api import create_app
    from warp_gauge.records import RecordStore, new_record

    samples = [
        {"iteration": i, "elapsed_ms": 0.03 + r * 0.001, "round": r}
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
        adapter_version="triton_quant_gemm@1",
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
            "shape_id": "quant_base",
            "component": "quantization",
            "gate_status": "passed",
        },
        started_at="2026-12-15T10:00:00.000Z",
    )
    RecordStore(tmp_path).append(record)
    charts = build_charts(
        [record], None, include_private=True, component="quantization"
    )
    assert {chart["component"] for chart in charts} == {"quantization"}
    assert any(chart["source_record_hashes"] for chart in charts)
    gemm_charts = build_charts(
        [record], None, include_private=True, component="gemm"
    )
    assert all(chart["source_record_hashes"] == [] for chart in gemm_charts)

    client = TestClient(create_app(tmp_path))
    payload = client.get(
        "/charts?component=quantization&include_private=true"
    ).json()
    assert {chart["component"] for chart in payload["charts"]} == {"quantization"}
