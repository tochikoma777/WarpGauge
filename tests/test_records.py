import pytest

from warp_gauge.errors import ContractError
from warp_gauge.records import (
    ArtifactStore,
    RecordStore,
    compute_record_hash,
    new_record,
    validate_run_record,
)

HASH = "a" * 64


def succeeded_record(*, run_id=None, elapsed=1.0, seed=0) -> dict:
    return new_record(
        impl_id=HASH,
        run_class="timing",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=seed,
        adapter_version="adapter@1",
        status="succeeded",
        raw_artifacts=[
            {
                "artifact_id": "1" * 64,
                "relative_path": "samples/run.json",
                "size_bytes": 1,
                "media_type": "application/json",
            }
        ],
        samples=[{"iteration": 0, "elapsed_ms": elapsed, "round": 0}],
        error_summary=None,
        lineage={
            "source_commit": None,
            "build_artifact_id": None,
            "reference_id": "2" * 64,
            "correctness_report_id": "3" * 64,
            "parent_record_hashes": [],
        },
        run_id=run_id,
    )


def test_record_hash_ignores_tracing_fields():
    first = succeeded_record()
    second = succeeded_record(run_id=first["run_id"], elapsed=1.0)
    second["started_at"] = "2000-01-01T00:00:00.000Z"
    second["finished_at"] = "2000-01-01T00:00:01.000Z"
    second["record_hash"] = compute_record_hash(second)
    assert first["record_hash"] == second["record_hash"]


def test_tampering_breaks_hash():
    record = succeeded_record()
    record["samples"][0]["elapsed_ms"] = 2.0
    with pytest.raises(ContractError) as excinfo:
        validate_run_record(record)
    assert excinfo.value.code == "hash_mismatch"


def test_succeeded_timing_requires_correctness_report():
    record = succeeded_record()
    record["lineage"]["correctness_report_id"] = None
    record["record_hash"] = compute_record_hash(record)
    with pytest.raises(ContractError) as excinfo:
        validate_run_record(record)
    assert excinfo.value.field == "lineage.correctness_report_id"


def test_failure_record_keeps_error_summary():
    record = new_record(
        impl_id=HASH,
        run_class="timing",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=0,
        adapter_version="adapter@1",
        status="failed",
        raw_artifacts=[],
        samples=[],
        error_summary={"stage": "correctness", "code": "gate_failed", "message": "no"},
        lineage={
            "source_commit": None,
            "build_artifact_id": None,
            "reference_id": None,
            "correctness_report_id": None,
            "parent_record_hashes": [],
        },
    )
    validate_run_record(record)


def test_interrupted_record_is_kept():
    record = new_record(
        impl_id=HASH,
        run_class="timing",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=0,
        adapter_version="adapter@1",
        status="interrupted",
        raw_artifacts=[],
        samples=[],
        error_summary={"stage": "measure", "code": "interrupted", "message": "SIGINT"},
        lineage={
            "source_commit": None,
            "build_artifact_id": None,
            "reference_id": None,
            "correctness_report_id": None,
            "parent_record_hashes": [],
        },
    )
    validate_run_record(record)
    assert record["status"] == "interrupted"


def test_store_is_idempotent_and_detects_run_id_conflict(tmp_path):
    store = RecordStore(tmp_path)
    record = succeeded_record()
    stored, created = store.append(record)
    assert created is True
    _, created_again = store.append(record)
    assert created_again is False

    conflicting = succeeded_record(run_id=record["run_id"], elapsed=2.0)
    with pytest.raises(ContractError) as excinfo:
        store.append(conflicting)
    assert excinfo.value.code == "id_conflict"


def test_artifact_store_is_content_addressed(tmp_path):
    store = ArtifactStore(tmp_path)
    ref = store.put_bytes("samples/a.json", b"hello", "application/json")
    assert ref["artifact_id"] == "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
    store.verify(ref)

    with pytest.raises(ContractError):
        store.put_bytes("samples/a.json", b"other", "application/json")


def test_artifact_store_rejects_traversal(tmp_path):
    store = ArtifactStore(tmp_path)
    with pytest.raises(ContractError):
        store.put_bytes("../escape.json", b"x", "application/json")
