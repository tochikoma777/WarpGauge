import pytest

torch = pytest.importorskip("torch")

from warp_gauge.adapters import triton_sampling_v2_invoke  # noqa: E402
from warp_gauge.charts import build_charts  # noqa: E402
from warp_gauge.components import COMPONENTS, get_component, shape_matrix_id  # noqa: E402
from warp_gauge.correctness import evaluate_dtype, validate_report  # noqa: E402
from warp_gauge.measure import input_trace_hash, protocol_for  # noqa: E402

SPEC = get_component("sampling_v2")


def run_gate(candidate, dtype="fp32", shapes=None, distributions=None):
    return evaluate_dtype(
        impl_id="a" * 64,
        dtype=dtype,
        candidate=candidate,
        seed=0,
        shapes=shapes or SPEC.shapes[:2],
        distributions=distributions or ["normal", "boundary_values"],
        reference=SPEC.reference,
        inputs=SPEC.generate,
        call_kwargs=SPEC.call_kwargs,
        tolerances=SPEC.tolerances,
        input_names=SPEC.input_names,
        component="sampling_v2",
        reference_name=SPEC.reference_id,
        shape_matrix_id_value=shape_matrix_id("sampling_v2", 0),
        tolerance_scope=SPEC.tolerance_scope,
    )


def test_sampling_v2_matrix_and_protocol_are_independent():
    assert "sampling_v2" in COMPONENTS
    assert [shape["shape_id"] for shape in SPEC.shapes] == [
        "sample_v2_min",
        "sample_v2_odd",
        "sample_v2_topk",
        "sample_v2_topp",
        "sample_v2_mixed",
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
        (1, 16, 1.0, 0, 1.0),
        (3, 33, 0.9, 5, 1.0),
        (5, 257, 1.1, 8, 1.0),
        (4, 768, 0.8, 0, 0.9),
        (8, 2048, 1.2, 32, 0.85),
    ]
    assert SPEC.input_names == ("logits", "uniforms")
    assert SPEC.tolerance_scope == "elementwise"
    protocol = protocol_for("sampling_v2")
    assert protocol["protocol_version"] == "sampling_v2_warm_v1"
    assert protocol["warmup_iterations"] == 25
    assert protocol["sample_iterations"] == 100
    assert protocol["round_count"] == 5
    assert protocol_for("sampling")["protocol_version"] == "sampling_warm_v1"


def test_sampling_v2_seed_determines_uniforms_and_input_trace():
    shape = SPEC.shapes[0]
    first = SPEC.generate(shape, "normal", 7, "fp32")
    second = SPEC.generate(shape, "normal", 7, "fp32")
    other = SPEC.generate(shape, "normal", 8, "fp32")
    assert SPEC.input_names == ("logits", "uniforms")
    assert torch.equal(first[0], second[0])
    assert torch.equal(first[1], second[1])
    assert not torch.equal(first[1], other[1])
    hash_a = input_trace_hash(first, shape, "fp32", 7, SPEC.input_names)
    hash_b = input_trace_hash(second, shape, "fp32", 7, SPEC.input_names)
    hash_c = input_trace_hash(other, shape, "fp32", 8, SPEC.input_names)
    assert hash_a == hash_b
    assert hash_a != hash_c


def test_reference_sampling_v2_is_one_hot_and_passes_gate():
    logits = torch.tensor(
        [[0.0, 0.0, 10.0, 0.0], [8.0, 7.0, 6.0, 5.0]], dtype=torch.float32
    )
    uniforms = torch.tensor([0.1, 0.9], dtype=torch.float32)
    out = SPEC.reference(logits, uniforms, temperature=1.0, top_k=2, top_p=1.0)
    assert torch.allclose(out.sum(dim=-1), torch.ones(2))
    assert torch.all((out == 0) | (out == 1))
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(SPEC.reference, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_sampling_v2_deliberate_wrong_and_ignored_uniforms_fail():
    def constant(logits, uniforms, *, temperature=1.0, top_k=0, top_p=1.0):
        return torch.zeros_like(logits)

    def ignores_uniforms(logits, uniforms, *, temperature=1.0, top_k=0, top_p=1.0):
        return SPEC.reference(
            logits,
            torch.zeros_like(uniforms),
            temperature=temperature,
            top_k=top_k,
            top_p=top_p,
        )

    for candidate in (constant, ignores_uniforms):
        report = run_gate(
            candidate,
            shapes=[SPEC.shapes[0]],
            distributions=["normal"],
        )
        validate_report(report)
        assert report["status"] == "failed"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="Triton requires CUDA")
def test_triton_sampling_v2_passes_small_gate():
    for dtype in ("fp32", "fp16", "bf16"):
        report = run_gate(triton_sampling_v2_invoke, dtype=dtype)
        validate_report(report)
        assert report["status"] == "passed"


def test_sampling_v2_charts_and_api_filter_by_component(tmp_path):
    from fastapi.testclient import TestClient

    from warp_gauge.api import create_app
    from warp_gauge.records import RecordStore, new_record

    samples = [
        {"iteration": i, "elapsed_ms": 0.05 + r * 0.001, "round": r}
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
        adapter_version="triton_sampling_v2@1",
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
            "shape_id": "sample_v2_mixed",
            "component": "sampling_v2",
            "gate_status": "passed",
        },
        started_at="2026-12-15T10:00:00.000Z",
    )
    RecordStore(tmp_path).append(record)
    charts = build_charts([record], None, include_private=True, component="sampling_v2")
    assert {chart["component"] for chart in charts} == {"sampling_v2"}
    assert any(chart["source_record_hashes"] for chart in charts)
    v1_charts = build_charts([record], None, include_private=True, component="sampling")
    assert all(chart["source_record_hashes"] == [] for chart in v1_charts)

    client = TestClient(create_app(tmp_path))
    payload = client.get("/charts?component=sampling_v2&include_private=true").json()
    assert {chart["component"] for chart in payload["charts"]} == {"sampling_v2"}
