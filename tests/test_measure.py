import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import ADAPTERS  # noqa: E402
from warp_gauge.correctness import SHAPES  # noqa: E402
from warp_gauge.measure import attention_warm_v1, round_summary, run_session  # noqa: E402


def test_round_summary_uses_round_medians():
    samples = [
        {"iteration": i, "round": r, "elapsed_ms": value}
        for r, values in enumerate(([1.0, 2.0], [3.0, 4.0], [5.0, 6.0]))
        for i, value in enumerate(values)
    ]
    summary = round_summary(samples)
    assert summary["round_medians"] == [1.5, 3.5, 5.5]
    assert summary["median_of_round_medians"] == 3.5
    assert summary["round_count"] == 3
    assert summary["sample_count"] == 6


@pytest.mark.skipif(not torch.cuda.is_available(), reason="attention_warm_v1 requires CUDA")
def test_session_runs_five_rotated_rounds():
    protocol = attention_warm_v1()
    protocol["warmup_iterations"] = 1
    protocol["sample_iterations"] = 3
    result = run_session(
        [ADAPTERS[1]],
        shape=SHAPES[0],
        dtype="fp32",
        seed=0,
        protocol=protocol,
    )
    entry = next(iter(result["results"].values()))
    assert entry["summary"]["round_count"] == 5
    assert entry["summary"]["sample_count"] == 15
    assert len({sample["round"] for sample in entry["samples"]}) == 5
    assert result["input_trace_hash"]
