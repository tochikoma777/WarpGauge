from warp_gauge.views import derive_latency_metric, validate_view_metric

IMPL = "a" * 64


def record(index: int, *, rounds: int = 5, elapsed: float = 1.0, status: str = "succeeded", impl=IMPL) -> dict:
    samples = [
        {"iteration": i, "elapsed_ms": elapsed + round_index * 0.1 + i * 0.01, "round": round_index}
        for round_index in range(rounds)
        for i in range(3)
    ]
    return {
        "impl_id": impl,
        "run_class": "timing",
        "status": status,
        "record_hash": f"{index + 1:064x}",
        "protocol_id": "b" * 64,
        "shape_matrix_id": "c" * 64,
        "env_fingerprint_id": "e" * 64,
        "code_version": "git:test",
        "samples": samples,
    }


def derive(records):
    return derive_latency_metric(
        records,
        impl_id=IMPL,
        component="attention",
        dtype="fp32",
        bootstrap_samples=200,
    )


def test_available_metric_is_deterministic():
    records = [record(0)]
    first = derive(records)
    second = derive(records)
    assert first["status"] == "available"
    assert first["value"] is not None
    assert first["round_count"] == 5
    assert first["sample_count"] == 15
    assert first["view_id"] == second["view_id"]
    assert first["value"] == second["value"]
    assert first["dispersion"]["iqr"] >= 0
    assert first["confidence_interval"]["method"] == "round_bootstrap"
    validate_view_metric(first)


def test_fewer_than_five_rounds_is_insufficient():
    view = derive([record(0, rounds=4)])
    assert view["status"] == "insufficient"
    assert view["value"] is None
    assert "round_count=4" in view["reason"]
    validate_view_metric(view)


def test_no_records_is_not_available():
    view = derive([])
    assert view["status"] == "not_available"
    assert view["source_record_hashes"] == []
    validate_view_metric(view)


def test_failed_records_are_excluded_from_latency():
    records = [record(0), record(1, status="failed", elapsed=999.0)]
    view = derive(records)
    assert view["status"] == "available"
    assert view["source_record_hashes"] == ["0" * 63 + "1"]
    assert view["sample_count"] == 15


def test_source_hashes_are_sorted_and_unique():
    records = [record(1), record(0), record(1)]
    view = derive(records)
    assert view["source_record_hashes"] == sorted(set(view["source_record_hashes"]))
