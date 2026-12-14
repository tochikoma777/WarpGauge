import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import triton_silu_invoke  # noqa: E402
from warp_gauge.charts import build_charts  # noqa: E402
from warp_gauge.components import get_component, shape_matrix_id  # noqa: E402
from warp_gauge.correctness import evaluate_dtype, validate_report  # noqa: E402
from warp_gauge.measure import protocol_for  # noqa: E402

SPEC = get_component("activation")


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
        component="activation",
        reference_name=SPEC.reference_id,
        shape_matrix_id_value=shape_matrix_id("activation", 0),
        tolerance_scope=SPEC.tolerance_scope,
    )


def test_activation_matrix_and_protocol_are_independent():
    ids = [shape["shape_id"] for shape in SPEC.shapes]
    assert ids == [
        "act_1d_odd",
        "act_2d_odd",
        "act_3d_odd",
        "act_4d_base",
        "act_4d_large",
    ]
    dims = [shape["shape"] for shape in SPEC.shapes]
    assert dims == [[4097], [17, 513], [2, 33, 129], [2, 8, 128, 64], [4, 16, 512, 128]]
    assert SPEC.input_names == ("x",)
    assert SPEC.tolerance_scope == "elementwise"
    assert protocol_for("activation")["protocol_version"] == "activation_warm_v1"


def test_reference_silu_matches_torch():
    from torch.nn import functional as F

    x = torch.randn(64, dtype=torch.float32)
    out = SPEC.reference(x)
    assert torch.allclose(out, F.silu(x), atol=1e-6, rtol=1e-5)
    x16 = x.to(torch.float16)
    out16 = SPEC.reference(x16)
    assert torch.allclose(
        out16, F.silu(x16.float()).to(torch.float16), atol=1e-6, rtol=1e-5
    )


def test_reference_activation_passes_gate():
    report = run_gate(SPEC.reference)
    validate_report(report)
    assert report["status"] == "passed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_silu_passes_small_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(triton_silu_invoke, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_activation_charts_filter_by_component():
    charts = build_charts([], None, include_private=True, component="activation")
    assert {chart["component"] for chart in charts} == {"activation"}
    attention = build_charts([], None, include_private=True, component="attention")
    assert {chart["component"] for chart in attention} == {"attention"}
