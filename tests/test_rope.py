import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import triton_rope_invoke  # noqa: E402
from warp_gauge.charts import build_charts  # noqa: E402
from warp_gauge.components import get_component, shape_matrix_id  # noqa: E402
from warp_gauge.correctness import evaluate_dtype, validate_report  # noqa: E402
from warp_gauge.measure import protocol_for  # noqa: E402

SPEC = get_component("rope")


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
        component="rope",
        reference_name=SPEC.reference_id,
        shape_matrix_id_value=shape_matrix_id("rope", 0),
        tolerance_scope=SPEC.tolerance_scope,
    )


def test_rope_matrix_and_protocol_are_independent():
    assert [shape["shape_id"] for shape in SPEC.shapes] == [
        "rope_min",
        "rope_odd",
        "rope_base",
        "rope_llama",
        "rope_large",
    ]
    assert [shape["shape"] for shape in SPEC.shapes] == [
        [1, 1, 1, 64],
        [2, 4, 17, 96],
        [2, 8, 128, 64],
        [4, 32, 512, 128],
        [2, 16, 1024, 128],
    ]
    assert SPEC.input_names == ("x",)
    assert SPEC.tolerance_scope == "elementwise"
    assert protocol_for("rope")["protocol_version"] == "rope_warm_v1"


def test_reference_rope_position_zero_is_identity():
    x = torch.randn(1, 2, 1, 64, dtype=torch.float32)
    out = SPEC.reference(x)
    assert torch.allclose(out, x, atol=1e-6, rtol=1e-5)


def test_reference_rope_matches_manual_formula():
    x = torch.randn(1, 1, 4, 8, dtype=torch.float32)
    out = SPEC.reference(x)
    half = 4
    freqs = 1.0 / (10000.0 ** (torch.arange(0, 8, 2, dtype=torch.float32) / 8))
    angles = torch.outer(torch.arange(4, dtype=torch.float32), freqs)
    cos, sin = torch.cos(angles), torch.sin(angles)
    expected = torch.cat(
        (
            x[..., :half] * cos - x[..., half:] * sin,
            x[..., half:] * cos + x[..., :half] * sin,
        ),
        dim=-1,
    )
    assert torch.allclose(out, expected, atol=1e-6, rtol=1e-5)


def test_reference_rope_passes_gate():
    report = run_gate(SPEC.reference)
    validate_report(report)
    assert report["status"] == "passed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_rope_passes_small_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(triton_rope_invoke, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_rope_charts_filter_by_component():
    charts = build_charts([], None, include_private=True, component="rope")
    assert {chart["component"] for chart in charts} == {"rope"}
