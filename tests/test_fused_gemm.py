import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import triton_fused_gemm_invoke  # noqa: E402
from warp_gauge.charts import build_charts  # noqa: E402
from warp_gauge.components import get_component, shape_matrix_id  # noqa: E402
from warp_gauge.correctness import evaluate_dtype, validate_report  # noqa: E402
from warp_gauge.measure import protocol_for  # noqa: E402

SPEC = get_component("fused_gemm")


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
        component="fused_gemm",
        reference_name=SPEC.reference_id,
        shape_matrix_id_value=shape_matrix_id("fused_gemm", 0),
        tolerance_scope=SPEC.tolerance_scope,
    )


def test_fused_gemm_matrix_and_protocol_are_independent():
    assert [shape["shape_id"] for shape in SPEC.shapes] == [
        "fused_min",
        "fused_odd",
        "fused_base",
        "fused_wide",
        "fused_large",
    ]
    dims = [(shape["M"], shape["N"], shape["K"]) for shape in SPEC.shapes]
    assert dims == [
        (2, 3, 5),
        (13, 29, 31),
        (384, 384, 384),
        (256, 1792, 640),
        (768, 1024, 512),
    ]
    assert SPEC.input_names == ("a", "b", "bias")
    assert SPEC.tolerance_scope == "matrix"
    assert protocol_for("fused_gemm")["protocol_version"] == "fused_gemm_warm_v1"


def test_reference_fused_gemm_matches_formula():
    from torch.nn import functional as F

    a = torch.randn(4, 8, dtype=torch.float32)
    b = torch.randn(8, 6, dtype=torch.float32)
    bias = torch.randn(6, dtype=torch.float32)
    out = SPEC.reference(a, b, bias)
    expected = F.gelu(torch.mm(a, b) + bias, approximate="tanh")
    assert torch.allclose(out, expected, atol=1e-6, rtol=1e-5)


def test_reference_fused_gemm_passes_gate():
    report = run_gate(SPEC.reference)
    validate_report(report)
    assert report["status"] == "passed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_fused_gemm_passes_small_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(triton_fused_gemm_invoke, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_fused_gemm_charts_filter_by_component():
    charts = build_charts([], None, include_private=True, component="fused_gemm")
    assert {chart["component"] for chart in charts} == {"fused_gemm"}
