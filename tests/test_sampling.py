import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import triton_sampling_invoke  # noqa: E402
from warp_gauge.charts import build_charts  # noqa: E402
from warp_gauge.components import get_component, shape_matrix_id  # noqa: E402
from warp_gauge.correctness import evaluate_dtype, validate_report  # noqa: E402
from warp_gauge.measure import protocol_for  # noqa: E402

SPEC = get_component("sampling")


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
        component="sampling",
        reference_name=SPEC.reference_id,
        shape_matrix_id_value=shape_matrix_id("sampling", 0),
        tolerance_scope=SPEC.tolerance_scope,
    )


def test_sampling_matrix_and_protocol_are_independent():
    assert [shape["shape_id"] for shape in SPEC.shapes] == [
        "sample_greedy",
        "sample_topk",
        "sample_topp",
        "sample_mixed",
        "sample_large",
    ]
    params = [
        (
            shape["B"],
            shape["V"],
            shape["temperature"],
            shape["top_k"],
            shape["top_p"],
        )
        for shape in SPEC.shapes
    ]
    assert params == [
        (2, 32, 1.0, 1, 1.0),
        (4, 128, 1.0, 8, 1.0),
        (4, 512, 0.8, 0, 0.9),
        (8, 1024, 1.2, 32, 0.85),
        (4, 4096, 0.7, 64, 0.95),
    ]
    assert SPEC.input_names == ("logits",)
    assert SPEC.tolerance_scope == "elementwise"
    assert protocol_for("sampling")["protocol_version"] == "sampling_warm_v1"


def test_reference_sampling_normalizes_and_filters():
    logits = torch.tensor(
        [[0.0, 0.0, 10.0, 0.0], [8.0, 7.0, 6.0, 5.0]], dtype=torch.float32
    )
    top1 = SPEC.reference(logits, temperature=1.0, top_k=1, top_p=1.0)
    assert torch.allclose(top1.sum(dim=-1), torch.ones(2))
    assert top1[0, 2] > 0
    assert top1[1, 0] > 0
    top_p = SPEC.reference(logits, temperature=1.0, top_k=0, top_p=0.5)
    assert torch.allclose(top_p.sum(dim=-1), torch.ones(2), atol=1e-5)
    assert (top_p >= 0).all()


def test_reference_sampling_passes_gate():
    report = run_gate(SPEC.reference)
    validate_report(report)
    assert report["status"] == "passed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_sampling_passes_small_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(triton_sampling_invoke, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_sampling_charts_filter_by_component():
    charts = build_charts([], None, include_private=True, component="sampling")
    assert {chart["component"] for chart in charts} == {"sampling"}
