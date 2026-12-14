import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import cublas_gemm_invoke, triton_gemm_invoke  # noqa: E402
from warp_gauge.charts import build_charts  # noqa: E402
from warp_gauge.components import get_component, shape_matrix_id  # noqa: E402
from warp_gauge.correctness import evaluate_dtype, validate_report  # noqa: E402
from warp_gauge.measure import gemm_warm_v1  # noqa: E402
from warp_gauge.records import RecordStore, new_record  # noqa: E402

SPEC = get_component("gemm")


def run_gate(candidate, dtype="fp32"):
    return evaluate_dtype(
        impl_id="a" * 64,
        dtype=dtype,
        candidate=candidate,
        seed=0,
        shapes=[SPEC.shapes[0], SPEC.shapes[1]],
        distributions=["normal", "negative"],
        reference=SPEC.reference,
        inputs=SPEC.generate,
        call_kwargs=SPEC.call_kwargs,
        tolerances=SPEC.tolerances,
        input_names=SPEC.input_names,
        component="gemm",
        reference_name=SPEC.reference_id,
        tolerance_scope=SPEC.tolerance_scope,
    )


def test_reference_candidate_passes():
    report = run_gate(SPEC.reference)
    validate_report(report)
    assert report["status"] == "passed"


def test_deliberate_zeros_fail_the_gate():
    def zeros(a, b):
        return torch.zeros((a.shape[0], b.shape[1]), device=a.device, dtype=a.dtype)

    report = run_gate(zeros)
    assert report["status"] == "failed"


def test_nan_candidate_fails_the_gate():
    def bad(a, b):
        return torch.full(
            (a.shape[0], b.shape[1]), float("nan"), device=a.device, dtype=a.dtype
        )

    report = run_gate(bad)
    assert report["status"] == "failed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_gemm_passes_a_small_gate():
    report = run_gate(triton_gemm_invoke)
    validate_report(report)
    assert report["status"] == "passed"


def test_shape_matrix_is_component_specific_and_stable():
    assert shape_matrix_id("gemm") == shape_matrix_id("gemm")
    assert shape_matrix_id("gemm") != shape_matrix_id("attention")


def test_gemm_protocol_version_is_distinct():
    protocol = gemm_warm_v1()
    assert protocol["protocol_version"] == "gemm_warm_v1"
    assert protocol["warmup_iterations"] == 25
    assert protocol["sample_iterations"] == 100
    assert protocol["round_count"] == 5


def _gemm_record() -> dict:
    samples = [
        {"iteration": i, "elapsed_ms": 0.06 + r * 0.001, "round": r}
        for r in range(5)
        for i in range(2)
    ]
    return new_record(
        impl_id="a" * 64,
        run_class="timing",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=0,
        adapter_version="triton_gemm@1",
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
            "shape_id": "gemm_base",
            "component": "gemm",
            "gate_status": "passed",
        },
        started_at="2026-12-13T10:00:00.000Z",
    )


def test_charts_and_api_filter_by_component(tmp_path):
    from fastapi.testclient import TestClient

    from warp_gauge.api import create_app

    record = _gemm_record()
    RecordStore(tmp_path).append(record)
    gemm_charts = build_charts([record], None, include_private=True, component="gemm")
    assert {chart["component"] for chart in gemm_charts} == {"gemm"}
    attention_charts = build_charts(
        [record], None, include_private=True, component="attention"
    )
    assert all(chart["source_record_hashes"] == [] for chart in attention_charts)

    client = TestClient(create_app(tmp_path))
    gemm_payload = client.get(
        "/charts?component=gemm&include_private=true"
    ).json()
    assert {chart["component"] for chart in gemm_payload["charts"]} == {"gemm"}
    assert client.get("/charts?component=unknown").status_code == 404


def test_cublas_gemm_passes_a_small_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(cublas_gemm_invoke, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"
