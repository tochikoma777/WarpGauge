import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import triton_rmsnorm_invoke  # noqa: E402
from warp_gauge.charts import build_charts  # noqa: E402
from warp_gauge.components import get_component, shape_matrix_id  # noqa: E402
from warp_gauge.correctness import evaluate_dtype, validate_report  # noqa: E402
from warp_gauge.measure import protocol_for  # noqa: E402

SPEC = get_component("norm")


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
        component="norm",
        reference_name=SPEC.reference_id,
        shape_matrix_id_value=shape_matrix_id("norm", 0),
        tolerance_scope=SPEC.tolerance_scope,
    )


def test_norm_matrix_and_protocol_are_independent():
    assert [shape["shape_id"] for shape in SPEC.shapes] == [
        "norm_min",
        "norm_odd",
        "norm_base",
        "norm_llama",
        "norm_large",
    ]
    assert [shape["shape"] for shape in SPEC.shapes] == [
        [1, 1, 64],
        [2, 17, 96],
        [2, 128, 512],
        [4, 256, 2048],
        [2, 512, 4096],
    ]
    assert SPEC.input_names == ("x", "weight")
    assert SPEC.tolerance_scope == "elementwise"
    assert protocol_for("norm")["protocol_version"] == "norm_warm_v1"


def test_reference_rmsnorm_matches_formula():
    x = torch.randn(2, 5, 64, dtype=torch.float32)
    weight = torch.randn(64, dtype=torch.float32)
    out = SPEC.reference(x, weight)
    rms = torch.rsqrt(x.pow(2).mean(dim=-1, keepdim=True) + 1e-5)
    assert torch.allclose(out, x * rms * weight, atol=1e-6, rtol=1e-5)
    x16 = x.to(torch.float16)
    out16 = SPEC.reference(x16, weight.to(torch.float16))
    assert out16.dtype == torch.float16


def test_reference_norm_passes_gate():
    report = run_gate(SPEC.reference)
    validate_report(report)
    assert report["status"] == "passed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_rmsnorm_passes_small_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(triton_rmsnorm_invoke, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_norm_charts_filter_by_component():
    charts = build_charts([], None, include_private=True, component="norm")
    assert {chart["component"] for chart in charts} == {"norm"}
