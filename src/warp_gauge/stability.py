"""Cross-session stability metrics for timing records.

The functions here never invent missing sessions or dates. When the minimum
coverage is not met, the payload is ``insufficient`` with an explicit reason and
all rank/stability metrics stay ``None``.
"""

from __future__ import annotations

import math
import random
import re
import statistics
from itertools import combinations
from typing import Any, Iterable

from .errors import ContractError

SCHEMA_VERSION = "stability_metric@1"
MIN_SESSIONS = 3
MIN_DATES = 2
_HASH_RE = re.compile(r"^[0-9a-f]{64}$")


def _fail(field: str, message: str, code: str = "validation_error") -> None:
    raise ContractError(code=code, field=field, message=message)


def _percentile(values: list[float], fraction: float) -> float:
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    position = (len(ordered) - 1) * fraction
    low, high = math.floor(position), math.ceil(position)
    if low == high:
        return ordered[low]
    weight = position - low
    return ordered[low] * (1 - weight) + ordered[high] * weight


def _session_of(record: dict[str, Any]) -> str:
    started_at = record.get("started_at")
    if not isinstance(started_at, str) or not started_at:
        raise ContractError(
            "validation_error", "started_at", "timing records require started_at"
        )
    return started_at


def _sample_median(records: Iterable[dict[str, Any]]) -> float | None:
    values = [
        float(sample["elapsed_ms"])
        for record in records
        for sample in record.get("samples", [])
    ]
    if not values:
        return None
    return statistics.median(values)


def _latency_by_session(records: list[dict[str, Any]]) -> dict[str, dict[str, float]]:
    grouped: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for record in records:
        session = _session_of(record)
        impl_id = record["impl_id"]
        grouped.setdefault(session, {}).setdefault(impl_id, []).append(record)
    result: dict[str, dict[str, float]] = {}
    for session, by_impl in grouped.items():
        for impl_id, impl_records in by_impl.items():
            median = _sample_median(impl_records)
            if median is not None:
                result.setdefault(session, {})[impl_id] = median
    return result


def _average_ranks(values: dict[str, float]) -> dict[str, float]:
    ordered = sorted(values.items(), key=lambda item: (item[1], item[0]))
    ranks: dict[str, float] = {}
    index = 0
    while index < len(ordered):
        end = index
        while end + 1 < len(ordered) and ordered[end + 1][1] == ordered[index][1]:
            end += 1
        average = ((index + 1) + (end + 1)) / 2.0
        for position in range(index, end + 1):
            ranks[ordered[position][0]] = average
        index = end + 1
    return ranks


def _pearson(left: list[float], right: list[float]) -> float | None:
    if len(left) != len(right) or len(left) < 2:
        return None
    mean_left = sum(left) / len(left)
    mean_right = sum(right) / len(right)
    numerator = sum(
        (left_item - mean_left) * (right_item - mean_right)
        for left_item, right_item in zip(left, right)
    )
    left_var = sum((item - mean_left) ** 2 for item in left)
    right_var = sum((item - mean_right) ** 2 for item in right)
    denominator = math.sqrt(left_var * right_var)
    return numerator / denominator if denominator else None


def _kendall(left: list[float], right: list[float]) -> float | None:
    if len(left) != len(right) or len(left) < 2:
        return None
    concordant = 0
    discordant = 0
    for first, second in combinations(range(len(left)), 2):
        product = (left[first] - left[second]) * (right[first] - right[second])
        if product > 0:
            concordant += 1
        elif product < 0:
            discordant += 1
    total = concordant + discordant
    return (concordant - discordant) / total if total else None


def _session_pairs(sessions: list[str]) -> list[tuple[str, str]]:
    return list(combinations(sessions, 2))


def _reversal_rate(by_session: dict[str, dict[str, float]]) -> float | None:
    comparisons = 0
    reversals = 0
    for first, second in _session_pairs(sorted(by_session)):
        common = sorted(set(by_session[first]) & set(by_session[second]))
        for left, right in combinations(common, 2):
            first_delta = by_session[first][left] - by_session[first][right]
            second_delta = by_session[second][left] - by_session[second][right]
            if first_delta == 0 or second_delta == 0:
                continue
            comparisons += 1
            if (first_delta > 0) != (second_delta > 0):
                reversals += 1
    return reversals / comparisons if comparisons else None


def _rank_correlations(
    by_session: dict[str, dict[str, float]],
) -> tuple[float | None, float | None]:
    spearman: list[float] = []
    kendall: list[float] = []
    for first, second in _session_pairs(sorted(by_session)):
        common = sorted(set(by_session[first]) & set(by_session[second]))
        if len(common) < 2:
            continue
        left = _average_ranks({impl: by_session[first][impl] for impl in common})
        right = _average_ranks({impl: by_session[second][impl] for impl in common})
        left_values = [left[impl] for impl in common]
        right_values = [right[impl] for impl in common]
        rho = _pearson(left_values, right_values)
        tau = _kendall(left_values, right_values)
        if rho is not None:
            spearman.append(rho)
        if tau is not None:
            kendall.append(tau)
    return (
        sum(spearman) / len(spearman) if spearman else None,
        sum(kendall) / len(kendall) if kendall else None,
    )


def _bootstrap_ci(values: list[float], samples: int, seed: int) -> dict[str, Any]:
    rng = random.Random(seed)
    medians = sorted(
        statistics.median([rng.choice(values) for _ in values])
        for _ in range(samples)
    )
    return {
        "level": 0.95,
        "lower": medians[int(0.025 * (samples - 1))],
        "upper": medians[int(0.975 * (samples - 1))],
        "method": "session_bootstrap",
        "bootstrap_samples": samples,
        "seed": seed,
    }


def _dispersion(values: list[float]) -> dict[str, float]:
    median = statistics.median(values)
    return {
        "iqr": _percentile(values, 0.75) - _percentile(values, 0.25),
        "mad": statistics.median([abs(item - median) for item in values]),
        "std": statistics.pstdev(values),
    }


def compute_stability(
    records: Iterable[dict[str, Any]],
    *,
    component: str = "attention",
    dtype: str | None = None,
    bootstrap_samples: int = 2000,
    bootstrap_seed: int = 0,
) -> dict[str, Any]:
    """Compute session/date coverage, rank stability and cross-session spread."""
    selected = [
        record
        for record in records
        if record.get("run_class") == "timing"
        and record.get("extensions", {}).get("component", "attention") == component
        and (dtype is None or record.get("extensions", {}).get("dtype") == dtype)
    ]
    succeeded = [record for record in selected if record.get("status") == "succeeded"]
    by_session = _latency_by_session(succeeded)
    latency_sessions = sorted(by_session)
    dates = sorted({session[:10] for session in latency_sessions})
    source_hashes = sorted({record["record_hash"] for record in succeeded})

    payload: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "status": "insufficient",
        "reason": None,
        "session_count": len(latency_sessions),
        "date_count": len(dates),
        "dates": dates,
        "sessions": latency_sessions,
        "impls": sorted(
            {impl for session in by_session.values() for impl in session}
        ),
        "rank_reversal_rate": None,
        "spearman": None,
        "kendall": None,
        "dispersion": None,
        "confidence_interval": None,
        "session_medians": {},
        "source_record_hashes": source_hashes,
    }

    if not latency_sessions:
        payload["reason"] = "no succeeded timing samples"
        return payload

    payload["session_medians"] = {
        impl: [
            {
                "session": session,
                "date": session[:10],
                "median_ms": by_session[session][impl],
            }
            for session in latency_sessions
            if impl in by_session[session]
        ]
        for impl in payload["impls"]
    }

    if len(latency_sessions) < MIN_SESSIONS:
        payload["reason"] = (
            f"session_count={len(latency_sessions)} < {MIN_SESSIONS}"
        )
        return payload
    if len(dates) < MIN_DATES:
        payload["reason"] = f"date_count={len(dates)} < {MIN_DATES}"
        return payload

    payload["status"] = "available"
    payload["reason"] = None
    payload["rank_reversal_rate"] = _reversal_rate(by_session)
    payload["spearman"], payload["kendall"] = _rank_correlations(by_session)
    payload["dispersion"] = {}
    payload["confidence_interval"] = {}
    for impl in payload["impls"]:
        values = [
            by_session[session][impl]
            for session in latency_sessions
            if impl in by_session[session]
        ]
        if len(values) < MIN_SESSIONS:
            continue
        payload["dispersion"][impl] = _dispersion(values)
        payload["confidence_interval"][impl] = _bootstrap_ci(
            values, bootstrap_samples, bootstrap_seed
        )
    return payload


def validate_stability(payload: dict[str, Any]) -> dict[str, Any]:
    required = {
        "schema_version",
        "status",
        "reason",
        "session_count",
        "date_count",
        "dates",
        "sessions",
        "impls",
        "rank_reversal_rate",
        "spearman",
        "kendall",
        "dispersion",
        "confidence_interval",
        "session_medians",
        "source_record_hashes",
    }
    if set(payload) != required:
        _fail("stability", f"expected exactly {sorted(required)}")
    if payload["schema_version"] != SCHEMA_VERSION:
        _fail("schema_version", f"expected {SCHEMA_VERSION!r}")
    if payload["status"] not in {"available", "insufficient"}:
        _fail("status", "expected available or insufficient")
    if payload["status"] == "available" and payload["reason"] is not None:
        _fail("reason", "available stability must have null reason")
    if payload["status"] != "available" and not payload["reason"]:
        _fail("reason", "insufficient stability requires a reason")
    for field in ("session_count", "date_count"):
        value = payload[field]
        if not isinstance(value, int) or isinstance(value, bool) or value < 0:
            _fail(field, "expected non-negative integer")
    for field in ("dates", "sessions", "impls", "source_record_hashes"):
        value = payload[field]
        if not isinstance(value, list) or value != sorted(value):
            _fail(field, "expected sorted array")
    if len(set(payload["source_record_hashes"])) != len(payload["source_record_hashes"]):
        _fail("source_record_hashes", "elements must be unique")
    for index, value in enumerate(payload["source_record_hashes"]):
        if not isinstance(value, str) or not _HASH_RE.fullmatch(value):
            _fail(f"source_record_hashes[{index}]", "expected 64 lowercase hex characters")
    return payload
