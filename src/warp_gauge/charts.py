"""ChartSpec @1: read-only chart payloads derived from RunRecords and ViewMetrics."""

from __future__ import annotations

import re
import statistics
from collections import Counter
from typing import Any, Iterable

from .canonical import content_id
from .components import COMPONENTS
from .errors import ContractError
from .stability import compute_stability, validate_stability
from .views import derive_latency_metric

SCHEMA_VERSION = "chart_spec@1"
CHART_TYPES = {"pareto", "comparison", "heatmap", "lineage", "stability", "roofline"}
_HASH_RE = re.compile(r"^[0-9a-f]{64}$")
_DEFAULT_METRIC = object()

QUESTIONS = {
    "pareto": "在正确性达标的前提下，哪个实现更快？",
    "comparison": "同一组件下各实现差异在哪？",
    "heatmap": "哪些 shape/dtype 组合最慢或失败？",
    "lineage": "这个点来自哪些运行？",
    "stability": "排序是否稳定？",
    "roofline": "该 kernel 离硬件上限多远？",
}


def _fail(field: str, message: str, code: str = "validation_error") -> None:
    raise ContractError(code=code, field=field, message=message)


def _visibility(record: dict[str, Any]) -> str:
    return str(record.get("extensions", {}).get("visibility", "public"))


def _visible(record: dict[str, Any], include_private: bool) -> bool:
    return include_private or _visibility(record) not in {"private", "closed"}


def _timing(records: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    return [record for record in records if record.get("run_class") == "timing"]


def _component(record: dict[str, Any]) -> str:
    return str(record.get("extensions", {}).get("component", "attention"))


def _dtype(record: dict[str, Any]) -> str:
    return str(record.get("extensions", {}).get("dtype", "unknown"))


def _shape(record: dict[str, Any]) -> str:
    return str(record.get("extensions", {}).get("shape_id", "unknown"))


def _primary_dtype(records: list[dict[str, Any]]) -> str:
    counts = Counter(_dtype(record) for record in records)
    if not counts:
        return "unknown"
    return sorted(counts.items(), key=lambda item: (-item[1], item[0]))[0][0]


def _dtype_scope(
    timing_records: list[dict[str, Any]], selected_dtype: str
) -> dict[str, Any]:
    available = sorted({_dtype(record) for record in timing_records})
    return {
        "selected": selected_dtype,
        "available": available,
        "primary": _primary_dtype(timing_records),
        "impl_count_selected": len(
            {
                record["impl_id"]
                for record in timing_records
                if _dtype(record) == selected_dtype
            }
        ),
        "impl_count_total": len({record["impl_id"] for record in timing_records}),
    }


def _shape_definitions(component: str, shape_ids: list[str]) -> dict[str, dict[str, Any]]:
    spec = COMPONENTS.get(component)
    if spec is None:
        return {}
    wanted = set(shape_ids)
    return {
        shape["shape_id"]: dict(shape)
        for shape in spec.shapes
        if shape.get("shape_id") in wanted
    }


def _failure_points(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    points = []
    for record in records:
        if record.get("status") == "succeeded":
            continue
        points.append(
            {
                "run_id": record["run_id"],
                "record_hash": record["record_hash"],
                "impl_id": record["impl_id"],
                "adapter_version": record.get("adapter_version"),
                "status": record.get("status"),
                "error_summary": record.get("error_summary"),
                "visibility": _visibility(record),
            }
        )
    return sorted(points, key=lambda item: item["run_id"])


def _failure_rates(records: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    counts: dict[str, list[int]] = {}
    for record in records:
        entry = counts.setdefault(record["impl_id"], [0, 0])
        entry[0] += 1
        if record.get("status") != "succeeded":
            entry[1] += 1
    return {
        impl_id: {
            "total": total,
            "failed": failed,
            "rate": failed / total if total else 0.0,
        }
        for impl_id, (total, failed) in counts.items()
    }


def _watermark(
    records: list[dict[str, Any]],
    environment: dict[str, Any] | None,
    *,
    include_private: bool,
) -> dict[str, Any]:
    env = environment or {}
    sessions = {
        record.get("started_at")
        for record in records
        if isinstance(record.get("started_at"), str)
    }
    dates = {session[:10] for session in sessions if session}
    return {
        "environment": env.get("gpu") or "环境未记录",
        "env_id": env.get("env_id"),
        "protocol_ids": sorted(
            {
                record["protocol_id"]
                for record in records
                if isinstance(record.get("protocol_id"), str)
            }
        ),
        "dtypes": sorted({_dtype(record) for record in records}),
        "shape_ids": sorted({_shape(record) for record in records}),
        "session_count": len(sessions),
        "date_count": len(dates),
        "visibility": "local" if include_private else "public_only",
    }


def _chart(
    *,
    chart_type: str,
    component: str,
    title: str,
    data: dict[str, Any],
    records: list[dict[str, Any]],
    environment: dict[str, Any] | None,
    include_private: bool,
    status: str,
    reason: str | None,
    source_record_hashes: list[str],
    metric: dict[str, Any] | None = None,
    include_metric: bool = True,
) -> dict[str, Any]:
    chart = {
        "schema_version": SCHEMA_VERSION,
        "chart_id": "",
        "chart_type": chart_type,
        "question": QUESTIONS[chart_type],
        "title": title,
        "component": component,
        "metric": (
            metric
            or {
                "name": "latency_ms",
                "unit": "ms",
                "direction": "lower_is_better",
            }
        )
        if include_metric
        else None,
        "status": status,
        "reason": reason,
        "watermark": _watermark(records, environment, include_private=include_private),
        "data": data,
        "failure_points": _failure_points(records),
        "source_record_hashes": sorted(set(source_record_hashes)),
    }
    chart["chart_id"] = content_id(
        {key: value for key, value in chart.items() if key != "chart_id"}
    )
    return chart


def _view_for(
    records: list[dict[str, Any]], *, impl_id: str, dtype: str, component: str
) -> dict[str, Any]:
    return derive_latency_metric(
        [record for record in records if record["impl_id"] == impl_id],
        impl_id=impl_id,
        component=component,
        dtype=dtype,
        bootstrap_samples=2000,
    )


def _pareto_chart(
    records: list[dict[str, Any]],
    environment: dict[str, Any] | None,
    include_private: bool,
    component: str,
    dtype: str | None = None,
) -> dict[str, Any]:
    dtype = dtype or _primary_dtype(records)
    scope = _dtype_scope(records, dtype)
    subset = [record for record in records if _dtype(record) == dtype]
    rates = _failure_rates(subset)
    points = []
    for impl_id in sorted({record["impl_id"] for record in subset}):
        impl_records = [record for record in subset if record["impl_id"] == impl_id]
        succeeded = [record for record in impl_records if record.get("status") == "succeeded"]
        view = _view_for(subset, impl_id=impl_id, dtype=dtype, component=component)
        first = succeeded[0] if succeeded else impl_records[0]
        points.append(
            {
                "impl_id": impl_id,
                "adapter_version": first.get("adapter_version"),
                "visibility": _visibility(first),
                "median_ms": view["value"],
                "correctness": "passed" if succeeded else "failed",
                "status": view["status"],
                "reason": view["reason"],
                "sample_count": view["sample_count"],
                "round_count": view["round_count"],
                "failure_rate": rates.get(
                    impl_id, {"total": 0, "failed": 0, "rate": 0.0}
                ),
                "source_record_hashes": view["source_record_hashes"],
            }
        )
    available = [point for point in points if point["median_ms"] is not None]
    source_hashes = [
        record["record_hash"]
        for record in subset
        if record.get("status") == "succeeded"
    ]
    if available:
        status = "available"
        reason = None
    else:
        status = "not_available"
        reason = "no succeeded timing samples for this dtype"
    return _chart(
        chart_type="pareto",
        component=component,
        title=f"速度 × 正确性 Pareto（{dtype}）",
        data={
            "dtype": dtype,
            "dtype_scope": scope,
            "points": points,
            "failure_rates": rates,
        },
        records=subset,
        environment=environment,
        include_private=include_private,
        status=status,
        reason=reason,
        source_record_hashes=source_hashes,
    )


def _comparison_chart(
    records: list[dict[str, Any]],
    environment: dict[str, Any] | None,
    include_private: bool,
    component: str,
    dtype: str | None = None,
) -> dict[str, Any]:
    dtype = dtype or _primary_dtype(records)
    scope = _dtype_scope(records, dtype)
    subset = [record for record in records if _dtype(record) == dtype]
    series = []
    for impl_id in sorted({record["impl_id"] for record in subset}):
        impl_records = [record for record in subset if record["impl_id"] == impl_id]
        succeeded = [record for record in impl_records if record.get("status") == "succeeded"]
        view = _view_for(subset, impl_id=impl_id, dtype=dtype, component=component)
        first = succeeded[0] if succeeded else impl_records[0]
        series.append(
            {
                "impl_id": impl_id,
                "adapter_version": first.get("adapter_version"),
                "visibility": _visibility(first),
                "median_ms": view["value"],
                "dispersion": view["dispersion"],
                "confidence_interval": view["confidence_interval"],
                "round_count": view["round_count"],
                "sample_count": view["sample_count"],
                "status": view["status"],
                "reason": view["reason"],
                "source_record_hashes": view["source_record_hashes"],
            }
        )
    available = [item for item in series if item["median_ms"] is not None]
    source_hashes = [
        record["record_hash"]
        for record in subset
        if record.get("status") == "succeeded"
    ]
    if available:
        status = "available"
        reason = None
    else:
        status = "not_available"
        reason = "no succeeded timing samples for this dtype"
    return _chart(
        chart_type="comparison",
        component=component,
        title=f"逐实现指标对比（{dtype}）",
        data={"dtype": dtype, "dtype_scope": scope, "series": series},
        records=subset,
        environment=environment,
        include_private=include_private,
        status=status,
        reason=reason,
        source_record_hashes=source_hashes,
    )


def _heatmap_chart(
    records: list[dict[str, Any]],
    environment: dict[str, Any] | None,
    include_private: bool,
    component: str,
) -> dict[str, Any]:
    shape_ids = sorted({_shape(record) for record in records})
    dtypes = sorted({_dtype(record) for record in records})
    cells = []
    for shape_id in shape_ids:
        for dtype in dtypes:
            selected_cells = [
                record
                for record in records
                if _shape(record) == shape_id and _dtype(record) == dtype
            ]
            for impl_id in sorted({record["impl_id"] for record in selected_cells}):
                selected = [
                    record
                    for record in selected_cells
                    if record["impl_id"] == impl_id
                ]
                succeeded = [
                    record for record in selected if record.get("status") == "succeeded"
                ]
                failed = [
                    record for record in selected if record.get("status") != "succeeded"
                ]
                samples = [
                    float(sample["elapsed_ms"])
                    for record in succeeded
                    for sample in record.get("samples", [])
                ]
                median = statistics.median(samples) if samples else None
                if median is not None:
                    status = "available"
                    reason = None
                elif failed:
                    status = "failed"
                    reason = "; ".join(
                        str(record.get("error_summary") or "run failed")
                        for record in failed
                    )
                else:
                    status = "not_available"
                    reason = "no timing samples"
                first = succeeded[0] if succeeded else (selected[0] if selected else {})
                total = len(selected)
                cells.append(
                    {
                        "shape_id": shape_id,
                        "dtype": dtype,
                        "impl_id": impl_id,
                        "adapter_version": first.get("adapter_version"),
                        "median_ms": median,
                        "status": status,
                        "reason": reason,
                        "sample_count": len(samples),
                        "failed_count": len(failed),
                        "total_count": total,
                        "failure_rate": {
                            "total": total,
                            "failed": len(failed),
                            "rate": len(failed) / total if total else 0.0,
                        },
                        "visibility": (
                            "private"
                            if any(
                                _visibility(record) in {"private", "closed"}
                                for record in selected
                            )
                            else "public"
                        ),
                        "source_record_hashes": sorted(
                            {record["record_hash"] for record in selected}
                        ),
                    }
                )
    source_hashes = [record["record_hash"] for record in records]
    available = [cell for cell in cells if cell["median_ms"] is not None]
    if available:
        status = "available"
        reason = None
    else:
        status = "not_available"
        reason = "no timing samples"
    return _chart(
        chart_type="heatmap",
        component=component,
        title="shape × dtype 热力",
        data={
            "shape_ids": shape_ids,
            "dtypes": dtypes,
            "impl_ids": sorted({cell["impl_id"] for cell in cells}),
            "cells": cells,
            "shape_definitions": _shape_definitions(component, shape_ids),
        },
        records=records,
        environment=environment,
        include_private=include_private,
        status=status,
        reason=reason,
        source_record_hashes=source_hashes,
    )


def _lineage_chart(
    records: list[dict[str, Any]],
    environment: dict[str, Any] | None,
    include_private: bool,
    component: str,
) -> dict[str, Any]:
    views: dict[tuple[str, str], dict[str, Any]] = {}
    for impl_id, dtype in sorted({(record["impl_id"], _dtype(record)) for record in records}):
        views[(impl_id, dtype)] = _view_for(
            records, impl_id=impl_id, dtype=dtype, component=component
        )
    entries = []
    for record in sorted(records, key=lambda item: (item.get("started_at", ""), item["run_id"])):
        view = views[(record["impl_id"], _dtype(record))]
        entries.append(
            {
                "run_id": record["run_id"],
                "record_hash": record["record_hash"],
                "impl_id": record["impl_id"],
                "adapter_version": record.get("adapter_version"),
                "status": record.get("status"),
                "started_at": record.get("started_at"),
                "dtype": _dtype(record),
                "shape_id": _shape(record),
                "visibility": _visibility(record),
                "source_commit": record.get("lineage", {}).get("source_commit"),
                "build_artifact_id": record.get("lineage", {}).get("build_artifact_id"),
                "env_fingerprint_id": record.get("env_fingerprint_id"),
                "code_version": record.get("code_version"),
                "view_id": view["view_id"],
                "view_source_record_hashes": view["source_record_hashes"],
                "error_summary": record.get("error_summary"),
            }
        )
    source_hashes = [record["record_hash"] for record in records]
    status = "available" if entries else "not_available"
    return _chart(
        chart_type="lineage",
        component=component,
        title="测量血缘",
        data={"entries": entries},
        records=records,
        environment=environment,
        include_private=include_private,
        status=status,
        reason=None if entries else "no timing records",
        source_record_hashes=source_hashes,
        include_metric=False,
    )


def _stability_chart(
    records: list[dict[str, Any]],
    environment: dict[str, Any] | None,
    include_private: bool,
    component: str,
    dtype: str | None = None,
) -> dict[str, Any]:
    dtype = dtype or _primary_dtype(records)
    scope = _dtype_scope(records, dtype)
    subset = [record for record in records if _dtype(record) == dtype]
    stability = compute_stability(subset, component=component, dtype=dtype)
    validate_stability(stability)
    visibility = {
        impl_id: (
            "private"
            if any(
                _visibility(record) in {"private", "closed"}
                for record in subset
                if record["impl_id"] == impl_id
            )
            else "public"
        )
        for impl_id in stability["impls"]
    }
    adapter_versions = {
        impl_id: next(
            (
                record.get("adapter_version")
                for record in subset
                if record["impl_id"] == impl_id
            ),
            None,
        )
        for impl_id in stability["impls"]
    }
    if stability["source_record_hashes"]:
        status = stability["status"]
        reason = stability["reason"]
    else:
        status = "not_available"
        reason = "no succeeded timing samples"
    return _chart(
        chart_type="stability",
        component=component,
        title=f"趋势稳定性（{dtype}）",
        data={
            "dtype": dtype,
            "dtype_scope": scope,
            "stability": stability,
            "visibility": visibility,
            "adapter_versions": adapter_versions,
        },
        records=records,
        environment=environment,
        include_private=include_private,
        status=status,
        reason=reason,
        source_record_hashes=stability["source_record_hashes"],
    )


def _roofline_chart(
    records: list[dict[str, Any]],
    environment: dict[str, Any] | None,
    include_private: bool,
    component: str,
) -> dict[str, Any]:
    env = environment or {}
    peak = env.get("peak_bandwidth")
    if peak is None:
        reason = env.get("unavailable_reasons", {}).get(
            "peak_bandwidth", "peak_bandwidth not measured"
        )
    else:
        reason = "roofline requires bytes/flops fields not present in RunRecord@1"
    return _chart(
        chart_type="roofline",
        component=component,
        title="Roofline / SOL",
        data={
            "peak_bandwidth": peak,
            "achieved_bandwidth": None,
            "sol_percent": None,
        },
        records=records,
        environment=environment,
        include_private=include_private,
        status="not_available",
        reason=reason,
        source_record_hashes=[],
        include_metric=False,
    )


def build_charts(
    records: Iterable[dict[str, Any]],
    environment: dict[str, Any] | None,
    *,
    include_private: bool = False,
    component: str = "attention",
    dtype: str | None = None,
) -> list[dict[str, Any]]:
    """Build deterministic ChartSpec payloads from the visible records."""
    visible = [
        record
        for record in records
        if _visible(record, include_private) and _component(record) == component
    ]
    timing = _timing(visible)
    charts = [
        _pareto_chart(timing, environment, include_private, component, dtype),
        _comparison_chart(timing, environment, include_private, component, dtype),
        _heatmap_chart(timing, environment, include_private, component),
        _stability_chart(timing, environment, include_private, component, dtype),
        _lineage_chart(timing, environment, include_private, component),
        _roofline_chart(timing, environment, include_private, component),
    ]
    for chart in charts:
        validate_chart_spec(chart)
    return charts


def validate_chart_spec(chart: dict[str, Any]) -> dict[str, Any]:
    required = {
        "schema_version",
        "chart_id",
        "chart_type",
        "question",
        "title",
        "component",
        "metric",
        "status",
        "reason",
        "watermark",
        "data",
        "failure_points",
        "source_record_hashes",
    }
    if set(chart) != required:
        _fail("chart_spec", f"expected exactly {sorted(required)}")
    if chart["schema_version"] != SCHEMA_VERSION:
        _fail("schema_version", f"expected {SCHEMA_VERSION!r}")
    if chart["chart_type"] not in CHART_TYPES:
        _fail("chart_type", f"expected one of {sorted(CHART_TYPES)}")
    if chart["question"] != QUESTIONS[chart["chart_type"]]:
        _fail("question", "must match the chart type question")
    if chart["status"] not in {"available", "not_available", "insufficient"}:
        _fail("status", "invalid status")
    if chart["status"] == "available" and chart["reason"] is not None:
        _fail("reason", "available charts must have null reason")
    if chart["status"] != "available" and not chart["reason"]:
        _fail("reason", "unavailable charts require a reason")
    if not isinstance(chart["data"], dict):
        _fail("data", "expected object")
    if not isinstance(chart["failure_points"], list):
        _fail("failure_points", "expected array")
    watermark = chart["watermark"]
    if not isinstance(watermark, dict) or not watermark.get("environment"):
        _fail("watermark", "must carry a non-empty environment")
    for key in (
        "env_id",
        "protocol_ids",
        "dtypes",
        "shape_ids",
        "session_count",
        "date_count",
        "visibility",
    ):
        if key not in watermark:
            _fail("watermark", f"missing field: {key}")
    hashes = chart["source_record_hashes"]
    if not isinstance(hashes, list) or hashes != sorted(hashes):
        _fail("source_record_hashes", "expected sorted array")
    if len(set(hashes)) != len(hashes):
        _fail("source_record_hashes", "elements must be unique")
    for index, value in enumerate(hashes):
        if not isinstance(value, str) or not _HASH_RE.fullmatch(value):
            _fail(f"source_record_hashes[{index}]", "expected 64 lowercase hex characters")
    expected = content_id(
        {key: value for key, value in chart.items() if key != "chart_id"}
    )
    if chart["chart_id"] != expected:
        _fail("chart_id", "does not match canonical payload", code="hash_mismatch")
    return chart
