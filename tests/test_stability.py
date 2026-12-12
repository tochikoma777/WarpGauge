from warp_gauge.stability import compute_stability, validate_stability


def timing_record(
    index: int,
    *,
    started_at: str,
    impl_id: str,
    elapsed: float,
    status: str = "succeeded",
    dtype: str = "fp32",
) -> dict:
    return {
        "run_id": f"run-{index}",
        "record_hash": f"{index:064x}",
        "impl_id": impl_id,
        "run_class": "timing",
        "status": status,
        "started_at": started_at,
        "adapter_version": f"adapter-{impl_id}",
        "samples": [
            {"iteration": iteration, "elapsed_ms": elapsed + iteration * 0.01, "round": 0}
            for iteration in range(3)
        ],
        "extensions": {"component": "attention", "dtype": dtype, "shape_id": "mha_base"},
    }


def records_for(sessions: list[tuple[str, float, float]]) -> list[dict]:
    records = []
    for index, (started_at, left, right) in enumerate(sessions):
        records.append(
            timing_record(
                index * 2, started_at=started_at, impl_id="a" * 64, elapsed=left
            )
        )
        records.append(
            timing_record(
                index * 2 + 1, started_at=started_at, impl_id="b" * 64, elapsed=right
            )
        )
    return records


def test_three_sessions_two_dates_is_available():
    records = records_for(
        [
            ("2026-12-10T10:00:00.000Z", 1.0, 2.0),
            ("2026-12-10T12:00:00.000Z", 1.1, 2.1),
            ("2026-12-11T09:00:00.000Z", 1.2, 2.2),
        ]
    )
    stability = compute_stability(records, bootstrap_samples=200)
    assert stability["status"] == "available"
    assert stability["reason"] is None
    assert stability["session_count"] == 3
    assert stability["date_count"] == 2
    assert stability["rank_reversal_rate"] == 0.0
    assert stability["spearman"] == 1.0
    assert stability["kendall"] == 1.0
    assert set(stability["dispersion"]) == {"a" * 64, "b" * 64}
    assert stability["confidence_interval"]["a" * 64]["method"] == "session_bootstrap"
    validate_stability(stability)


def test_rank_reversal_is_detected():
    records = records_for(
        [
            ("2026-12-10T10:00:00.000Z", 1.0, 2.0),
            ("2026-12-10T12:00:00.000Z", 3.0, 2.0),
            ("2026-12-11T09:00:00.000Z", 1.0, 2.0),
        ]
    )
    stability = compute_stability(records, bootstrap_samples=200)
    assert stability["status"] == "available"
    assert stability["rank_reversal_rate"] == 2 / 3
    assert stability["spearman"] is not None and stability["spearman"] < 1.0
    assert stability["kendall"] is not None and stability["kendall"] < 1.0
    validate_stability(stability)


def test_same_date_is_insufficient_and_metrics_stay_null():
    records = records_for(
        [
            ("2026-12-11T09:00:00.000Z", 1.0, 2.0),
            ("2026-12-11T10:00:00.000Z", 1.1, 2.1),
            ("2026-12-11T11:00:00.000Z", 1.2, 2.2),
        ]
    )
    stability = compute_stability(records)
    assert stability["status"] == "insufficient"
    assert "date_count=1 < 2" in stability["reason"]
    assert stability["rank_reversal_rate"] is None
    assert stability["spearman"] is None
    assert stability["kendall"] is None
    assert stability["dispersion"] is None
    assert stability["confidence_interval"] is None
    assert stability["session_count"] == 3
    validate_stability(stability)


def test_two_sessions_is_insufficient():
    records = records_for(
        [
            ("2026-12-10T10:00:00.000Z", 1.0, 2.0),
            ("2026-12-11T10:00:00.000Z", 1.1, 2.1),
        ]
    )
    stability = compute_stability(records)
    assert stability["status"] == "insufficient"
    assert "session_count=2 < 3" in stability["reason"]
    validate_stability(stability)


def test_failed_records_do_not_enter_rankings():
    records = records_for(
        [
            ("2026-12-10T10:00:00.000Z", 1.0, 2.0),
            ("2026-12-10T12:00:00.000Z", 1.1, 2.1),
            ("2026-12-11T09:00:00.000Z", 1.2, 2.2),
        ]
    )
    records.append(
        timing_record(
            99,
            started_at="2026-12-11T10:00:00.000Z",
            impl_id="c" * 64,
            elapsed=0.01,
            status="failed",
        )
    )
    stability = compute_stability(records)
    assert stability["status"] == "available"
    assert "c" * 64 not in stability["impls"]
    assert "c" * 64 not in stability["session_medians"]


def test_stability_is_deterministic():
    records = records_for(
        [
            ("2026-12-10T10:00:00.000Z", 1.0, 2.0),
            ("2026-12-10T12:00:00.000Z", 1.1, 2.1),
            ("2026-12-11T09:00:00.000Z", 1.2, 2.2),
        ]
    )
    assert compute_stability(records) == compute_stability(records)
