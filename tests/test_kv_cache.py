import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import triton_kv_cache_invoke  # noqa: E402
from warp_gauge.charts import build_charts  # noqa: E402
from warp_gauge.components import get_component, shape_matrix_id  # noqa: E402
from warp_gauge.correctness import evaluate_dtype, validate_report  # noqa: E402
from warp_gauge.measure import protocol_for  # noqa: E402

SPEC = get_component("kv_cache")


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
        component="kv_cache",
        reference_name=SPEC.reference_id,
        shape_matrix_id_value=shape_matrix_id("kv_cache", 0),
        tolerance_scope=SPEC.tolerance_scope,
    )


def test_kv_cache_matrix_and_protocol_are_independent():
    assert [shape["shape_id"] for shape in SPEC.shapes] == [
        "kv_min",
        "kv_odd",
        "kv_decode",
        "kv_base",
        "kv_large",
    ]
    params = [
        (
            shape["B"],
            shape["Hkv"],
            shape["capacity"],
            shape["L_new"],
            shape["D"],
            shape["offset"],
        )
        for shape in SPEC.shapes
    ]
    assert params == [
        (1, 1, 8, 1, 64, 0),
        (2, 4, 33, 7, 64, 5),
        (1, 8, 256, 1, 128, 17),
        (2, 8, 1024, 64, 128, 128),
        (4, 8, 1024, 128, 128, 256),
    ]
    assert SPEC.input_names == ("cache_k", "cache_v", "k_new", "v_new")
    assert SPEC.tolerance_scope == "elementwise"
    protocol = protocol_for("kv_cache")
    assert protocol["protocol_version"] == "kv_cache_warm_v1"
    assert protocol["warmup_iterations"] == 25
    assert protocol["sample_iterations"] == 100
    assert protocol["round_count"] == 5


def test_reference_kv_cache_copy_is_out_of_place_and_typed():
    cache_k = torch.arange(24, dtype=torch.float32).reshape(1, 1, 6, 4)
    cache_v = cache_k + 100.0
    k_new = torch.full((1, 1, 2, 4), -1.0)
    v_new = torch.full((1, 1, 2, 4), -2.0)
    before = (cache_k.clone(), cache_v.clone())
    out_k, out_v = SPEC.reference(
        cache_k, cache_v, k_new, v_new, offset=2
    )
    assert torch.equal(cache_k, before[0])
    assert torch.equal(cache_v, before[1])
    assert torch.equal(out_k[:, :, 2:4, :], k_new)
    assert torch.equal(out_v[:, :, 2:4, :], v_new)
    assert torch.equal(out_k[:, :, :2, :], cache_k[:, :, :2, :])
    assert torch.equal(out_k[:, :, 4:, :], cache_k[:, :, 4:, :])
    assert out_k.dtype == cache_k.dtype

    for dtype in (torch.float16, torch.bfloat16):
        k16 = cache_k.to(dtype)
        v16 = cache_v.to(dtype)
        kn16 = k_new.to(dtype)
        vn16 = v_new.to(dtype)
        ok, ov = SPEC.reference(k16, v16, kn16, vn16, offset=2)
        assert ok.dtype == dtype and ov.dtype == dtype
        assert torch.equal(ok[:, :, 2:4, :], kn16)


def test_reference_kv_cache_passes_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(SPEC.reference, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_kv_cache_deliberate_zeros_and_unchanged_candidates_fail():
    def zeros(cache_k, cache_v, k_new, v_new, *, offset=0):
        return (
            torch.zeros_like(cache_k),
            torch.zeros_like(cache_v),
        )

    def unchanged(cache_k, cache_v, k_new, v_new, *, offset=0):
        return cache_k.clone(), cache_v.clone()

    def bad(cache_k, cache_v, k_new, v_new, *, offset=0):
        return (
            torch.full_like(cache_k, float("nan")),
            torch.full_like(cache_v, float("nan")),
        )

    for candidate in (zeros, unchanged, bad):
        report = run_gate(candidate)
        validate_report(report)
        assert report["status"] == "failed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_kv_cache_passes_small_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(triton_kv_cache_invoke, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_kv_cache_charts_and_api_filter_by_component(tmp_path):
    from fastapi.testclient import TestClient

    from warp_gauge.api import create_app
    from warp_gauge.records import RecordStore, new_record

    samples = [
        {"iteration": i, "elapsed_ms": 0.02 + r * 0.001, "round": r}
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
        adapter_version="triton_kv_cache@1",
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
            "shape_id": "kv_base",
            "component": "kv_cache",
            "gate_status": "passed",
        },
        started_at="2026-12-15T10:00:00.000Z",
    )
    RecordStore(tmp_path).append(record)
    charts = build_charts([record], None, include_private=True, component="kv_cache")
    assert {chart["component"] for chart in charts} == {"kv_cache"}
    assert any(chart["source_record_hashes"] for chart in charts)
    attention = build_charts(
        [record], None, include_private=True, component="attention"
    )
    assert all(chart["source_record_hashes"] == [] for chart in attention)

    client = TestClient(create_app(tmp_path))
    payload = client.get("/charts?component=kv_cache&include_private=true").json()
    assert {chart["component"] for chart in payload["charts"]} == {"kv_cache"}
