import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import triton_invoke  # noqa: E402
from warp_gauge.correctness import (  # noqa: E402
    SHAPES,
    evaluate_dtype,
    reference_attention,
    shape_supported,
    skipped_dtype_report,
    validate_report,
)


def run_gate(candidate, *, shapes=None, distributions=None):
    return evaluate_dtype(
        impl_id="a" * 64,
        dtype="fp32",
        candidate=candidate,
        seed=0,
        shapes=shapes or [SHAPES[0]],
        distributions=distributions or ["normal"],
    )


def test_reference_candidate_passes():
    report = run_gate(reference_attention)
    validate_report(report)
    assert report["status"] == "passed"


def test_deliberate_zeros_fail_the_gate():
    def zeros(q, k, v, *, causal, scale=None):
        return torch.zeros_like(q)

    report = run_gate(zeros)
    assert report["status"] == "failed"
    assert any(case["status"] == "failed" for case in report["results"])


def test_nan_candidate_fails_the_gate():
    def bad(q, k, v, *, causal, scale=None):
        return torch.full_like(q, float("nan"))

    report = run_gate(bad)
    assert report["status"] == "failed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_candidate_passes_a_small_gate():
    report = run_gate(triton_invoke)
    validate_report(report)
    assert report["status"] == "passed"


def test_shape_supported_checks_declared_constraints():
    shape = {"shape_id": "s", "M": 17, "N": 19, "K": 23}
    assert shape_supported(shape, {"M": [1, 17], "N": 19})
    assert not shape_supported(shape, {"M": [1, 2]})
    assert not shape_supported(shape, {"K": 512})
    assert shape_supported(shape, {"B": [1]})


def test_skipped_dtype_report_validates():
    report = skipped_dtype_report(
        impl_id="a" * 64,
        dtype="fp32",
        component="gemm",
        reference_name="reference_gemm_torch_mm@1",
        shape_matrix_id_value="b" * 64,
        tolerances={"fp32": {"rtol": 1e-4, "atol": 1e-4}},
    )
    assert report["status"] == "skipped"
    assert report["results"] == []
    assert "dtype" in report["unavailable_reasons"]
    validate_report(report)
