"""ViewMetric @1: deterministic, read-only derivation from RunRecords."""

from __future__ import annotations

import math
import random
import statistics
from typing import Any, Iterable

from .canonical import content_id
from .errors import ContractError

SCHEMA_VERSION = "view_metric@1"
DERIVATION_VERSION = "latency_round_median_v1"


def _failure(field: str, message: str, code: str = "validation_error") -> None:
    raise ContractError(code=code, field=field, message=message)


def comparability_group(
    *,
    component: str,
    dtype: str,
    protocol_id: str,
    shape_matrix_id: str,
    env_fingerprint_id: str,
    code_version: str,
    run_class: str,
) -> str:
    """Content hash of the fields that must match before ranking is allowed."""
    return content_id(
        {
            "component": component,
            "dtype": dtype,
            "protocol_id": protocol_id,
            "shape_matrix_id": shape_matrix_id,
            "env_fingerprint_id": env_fingerprint_id,
            "code_version": code_version,
            "run_class": run_class,
        }
    )


def _round_medians(records: Iterable[dict[str, Any]]) -> tuple[list[float], int]:
    grouped: dict[int, list[float]] = {}
    sample_count = 0
    for record in records:
        for sample in record.get("samples", []):
            elapsed = float(sample["elapsed_ms"])
            grouped.setdefault(int(sample.get("round", 0)), []).append(elapsed)
            sample_count += 1
    medians = [statistics.median(values) for values in grouped.values()]
    return medians, sample_count


def _percentile(values: list[float], fraction: float) -> float:
    if not values:
        raise ValueError("empty values")
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    position = (len(ordered) - 1) * fraction
    lower = math.floor(position)
    upper = math.ceil(position)
    if lower == upper:
        return ordered[lower]
    weight = position - lower
    return ordered[lower] * (1 - weight) + ordered[upper] * weight


def _bootstrap_ci(
    round_medians: list[float], samples: int, seed: int
) -> dict[str, Any]:
    rng = random.Random(seed)
    generated = sorted(
        statistics.median([rng.choice(round_medians) for _ in round_medians])
        for _ in range(samples)
    )
    lower = generated[int(0.025 * (samples - 1))]
    upper = generated[int(0.975 * (samples - 1))]
    return {
        "level": 0.95,
        "lower": lower,
        "upper": upper,
        "method": "round_bootstrap",
        "bootstrap_samples": samples,
        "seed": seed,
    }


def derive_latency_metric(
    records: Iterable[dict[str, Any]],
    *,
    impl_id: str,
    component: str,
    dtype: str,
    metric_name: str = "latency_ms",
    aggregation: str = "median",
    derivation_version: str = DERIVATION_VERSION,
    bootstrap_samples: int = 10_000,
    bootstrap_seed: int = 0,
) -> dict[str, Any]:
    """Derive a latency view from succeeded timing records for one implementation."""
    selected = [
        record
        for record in records
        if record["impl_id"] == impl_id
        and record["run_class"] == "timing"
        and record["status"] == "succeeded"
    ]
    source_hashes = sorted({record["record_hash"] for record in selected})
    first = selected[0] if selected else None
    group = (
        comparability_group(
            component=component,
            dtype=dtype,
            protocol_id=first["protocol_id"],
            shape_matrix_id=first["shape_matrix_id"],
            env_fingerprint_id=first["env_fingerprint_id"],
            code_version=first["code_version"],
            run_class=first["run_class"],
        )
        if first
        else content_id(
            {
                "component": component,
                "dtype": dtype,
                "impl_id": impl_id,
                "reason": "no succeeded timing records",
            }
        )
    )

    view = {
        "schema_version": SCHEMA_VERSION,
        "view_id": "",
        "metric_name": metric_name,
        "value": None,
        "unit": "ms",
        "direction": "lower_is_better",
        "aggregation": aggregation,
        "dispersion": None,
        "confidence_interval": None,
        "sample_count": 0,
        "round_count": 0,
        "comparability_group": group,
        "source_record_hashes": source_hashes,
        "derivation_version": derivation_version,
        "status": "not_available",
        "reason": "no succeeded timing records for this implementation",
        "extensions": {"impl_id": impl_id},
    }

    if not selected:
        view["view_id"] = _view_id(view)
        return view

    round_medians, sample_count = _round_medians(selected)
    view["sample_count"] = sample_count
    view["round_count"] = len(round_medians)

    if not round_medians:
        view["reason"] = "no timing samples"
        view["view_id"] = _view_id(view)
        return view
    if len(round_medians) < 5:
        view["status"] = "insufficient"
        view["reason"] = f"round_count={len(round_medians)} < 5"
        view["view_id"] = _view_id(view)
        return view

    value = statistics.median(round_medians)
    if not math.isfinite(value):
        view["reason"] = "non-finite median"
        view["view_id"] = _view_id(view)
        return view

    q1 = _percentile(round_medians, 0.25)
    q3 = _percentile(round_medians, 0.75)
    median = statistics.median(round_medians)
    mad = statistics.median([abs(item - median) for item in round_medians])

    view.update(
        {
            "value": value,
            "dispersion": {"iqr": q3 - q1, "mad": mad, "std": statistics.pstdev(round_medians)},
            "confidence_interval": _bootstrap_ci(
                round_medians, bootstrap_samples, bootstrap_seed
            ),
            "status": "available",
            "reason": None,
        }
    )
    view["view_id"] = _view_id(view)
    return view


def _view_id(view: dict[str, Any]) -> str:
    return content_id(
        {
            "schema_version": view["schema_version"],
            "metric_name": view["metric_name"],
            "aggregation": view["aggregation"],
            "comparability_group": view["comparability_group"],
            "source_record_hashes": view["source_record_hashes"],
            "derivation_version": view["derivation_version"],
        }
    )


def validate_view_metric(view: dict[str, Any]) -> dict[str, Any]:
    required = {
        "schema_version",
        "view_id",
        "metric_name",
        "value",
        "unit",
        "direction",
        "aggregation",
        "dispersion",
        "confidence_interval",
        "sample_count",
        "round_count",
        "comparability_group",
        "source_record_hashes",
        "derivation_version",
        "status",
        "reason",
        "extensions",
    }
    if set(view) != required:
        _failure("view_metric", f"expected exactly {sorted(required)}")
    if view["status"] not in {"available", "not_available", "insufficient"}:
        _failure("status", "invalid status")
    if view["status"] == "available" and view["reason"] is not None:
        _failure("reason", "available views must have null reason")
    if view["status"] != "available" and not view["reason"]:
        _failure("reason", "unavailable views require a reason")
    if view["view_id"] != _view_id(view):
        _failure("view_id", "does not match canonical derivation", code="hash_mismatch")
    return view
