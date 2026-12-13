"""Diagnostic timeline capture, minimal rule library and append-only store."""

from __future__ import annotations

import json
import shutil
import statistics
import subprocess
import time
from pathlib import Path
from typing import Any, Callable

from .auxiliary import validate_diagnostic_report, validate_rule_hit
from .canonical import canonical_json, content_id
from .components import get_component
from .measure import input_trace_hash

try:
    import torch
except Exception:  # pragma: no cover
    torch = None

KERNEL_TIME_SHARE_THRESHOLD = 0.95
LAUNCH_OVERHEAD_THRESHOLD_MS = 0.005


def _rule_hit(
    rule_id: str,
    *,
    status: str,
    message: str,
    evidence_refs: list[str],
) -> dict[str, Any]:
    hit = {
        "rule_id": rule_id,
        "rule_version": "1",
        "status": status,
        "evidence_refs": evidence_refs,
        "message": message,
    }
    validate_rule_hit(hit)
    return hit


def evaluate_rule_hits(metrics: dict[str, Any]) -> list[dict[str, Any]]:
    """Recompute the minimal rule set from recorded metrics only."""
    hits: list[dict[str, Any]] = []

    share = metrics.get("kernel_time_share")
    if isinstance(share, (int, float)) and not isinstance(share, bool):
        matched = share < KERNEL_TIME_SHARE_THRESHOLD
        hits.append(
            _rule_hit(
                "kernel_time_share",
                status="matched" if matched else "not_matched",
                message=(
                    f"kernel time share {share:.4f} "
                    f"{'below' if matched else 'at or above'} "
                    f"threshold {KERNEL_TIME_SHARE_THRESHOLD:.2f}"
                ),
                evidence_refs=["metrics.kernel_time_share", "timeline.json"],
            )
        )
    else:
        hits.append(
            _rule_hit(
                "kernel_time_share",
                status="not_evaluated",
                message="kernel_time_share not available",
                evidence_refs=[],
            )
        )

    overhead = metrics.get("launch_overhead_ms_per_iteration")
    if isinstance(overhead, (int, float)) and not isinstance(overhead, bool):
        matched = overhead > LAUNCH_OVERHEAD_THRESHOLD_MS
        hits.append(
            _rule_hit(
                "launch_overhead",
                status="matched" if matched else "not_matched",
                message=(
                    f"launch/other overhead {overhead:.6f} ms per iteration "
                    f"{'above' if matched else 'at or below'} "
                    f"threshold {LAUNCH_OVERHEAD_THRESHOLD_MS:.3f} ms"
                ),
                evidence_refs=[
                    "metrics.launch_overhead_ms_per_iteration",
                    "timeline.json",
                ],
            )
        )
    else:
        hits.append(
            _rule_hit(
                "launch_overhead",
                status="not_evaluated",
                message="launch_overhead_ms_per_iteration not available",
                evidence_refs=[],
            )
        )

    return hits


def _summary(
    metrics: dict[str, Any], hits: list[dict[str, Any]], status: str, reason: str | None
) -> str:
    if status != "available":
        return reason or "diagnosis not available"
    share = metrics.get("kernel_time_share")
    overhead = metrics.get("launch_overhead_ms_per_iteration")
    if not isinstance(share, (int, float)) or not isinstance(overhead, (int, float)):
        return "timeline captured; rule metrics not available"
    matched = [hit["rule_id"] for hit in hits if hit["status"] == "matched"]
    suffix = f"; matched: {', '.join(matched)}" if matched else "; no rule matched"
    return (
        f"kernel time share {share:.4f}; "
        f"launch/other overhead {overhead:.6f} ms per iteration{suffix}"
    )


def build_report(
    *,
    run_id: str,
    tool: str,
    version: str,
    window_filter: dict[str, Any],
    metrics: dict[str, Any],
    status: str,
    reason: str | None,
    replay_flags: dict[str, Any] | None = None,
) -> dict[str, Any]:
    hits = evaluate_rule_hits(metrics) if status == "available" else []
    report: dict[str, Any] = {
        "diag_id": "",
        "run_id": run_id,
        "tool": tool,
        "window_filter": window_filter,
        "metrics": metrics,
        "rule_hits": hits,
        "attribution": {
            "summary": _summary(metrics, hits, status, reason),
            "rule_ids": [hit["rule_id"] for hit in hits],
        },
        "replay_flags": replay_flags
        or {"cache_cleared": False, "clock_locked": False, "replay": False},
        "status": status,
        "reason": reason,
        "version": version,
    }
    report["diag_id"] = content_id(
        {key: value for key, value in report.items() if key != "diag_id"}
    )
    validate_diagnostic_report(report)
    return report


def capture_timeline(
    invoke: Callable,
    *,
    component: str = "attention",
    shape: dict[str, Any],
    dtype: str,
    seed: int,
    distribution: str,
    iterations: int,
    warmup: int,
) -> dict[str, Any]:
    """Capture per-iteration CUDA-event intervals plus wall-clock window."""
    if torch is None or not torch.cuda.is_available():
        raise RuntimeError("CUDA is required for cuda_events diagnostics")
    if iterations <= 0 or warmup < 0:
        raise ValueError("iterations must be positive and warmup non-negative")

    spec = get_component(component)
    inputs = spec.generate(shape, distribution, seed, dtype)
    call_kwargs = spec.call_kwargs(shape)
    for _ in range(warmup):
        invoke(*inputs, **call_kwargs)
    torch.cuda.synchronize()

    starts = [torch.cuda.Event(enable_timing=True) for _ in range(iterations)]
    ends = [torch.cuda.Event(enable_timing=True) for _ in range(iterations)]
    started = time.perf_counter()
    for index in range(iterations):
        starts[index].record()
        invoke(*inputs, **call_kwargs)
        ends[index].record()
    torch.cuda.synchronize()
    wall_ms = (time.perf_counter() - started) * 1000.0

    kernel_ms = [start.elapsed_time(end) for start, end in zip(starts, ends)]
    rows: list[dict[str, Any]] = []
    for index, elapsed in enumerate(kernel_ms):
        start_offset = starts[0].elapsed_time(starts[index]) if index else 0.0
        end_offset = starts[0].elapsed_time(ends[index])
        gap = max(0.0, ends[index - 1].elapsed_time(starts[index])) if index else 0.0
        rows.append(
            {
                "iteration": index,
                "start_offset_ms": round(start_offset, 6),
                "end_offset_ms": round(end_offset, 6),
                "kernel_ms": round(elapsed, 6),
                "gap_ms": round(gap, 6),
            }
        )

    kernel_total = sum(kernel_ms)
    gaps_total = sum(row["gap_ms"] for row in rows)
    overhead_total = max(0.0, wall_ms - kernel_total)
    metrics = {
        "iteration_count": iterations,
        "warmup_iterations": warmup,
        "kernel_ms_total": round(kernel_total, 6),
        "kernel_ms_median": round(statistics.median(kernel_ms), 6),
        "window_ms": round(wall_ms, 6),
        "kernel_time_share": round(kernel_total / wall_ms, 6) if wall_ms else None,
        "launch_overhead_ms_per_iteration": round(overhead_total / iterations, 6),
        "launch_overhead_ratio": round(overhead_total / wall_ms, 6) if wall_ms else None,
        "event_gap_ms_total": round(gaps_total, 6),
    }
    version = getattr(torch, "__version__", "unknown")
    return {
        "tool": "cuda_events",
        "version": version,
        "shape": shape,
        "dtype": dtype,
        "seed": seed,
            "distribution": distribution,
            "call_kwargs": call_kwargs,
        "input_trace_hash": input_trace_hash(
            inputs, shape, dtype, seed, spec.input_names
        ),
        "metrics": metrics,
        "samples": rows,
        "timeline": {
            "tool": "cuda_events",
            "version": version,
            "window_filter": {
                "kind": "post_warmup",
                "warmup_iterations": warmup,
                "iteration_start": 0,
                "iteration_end": iterations - 1,
            },
            "metrics": metrics,
            "iterations": rows,
        },
    }


def probe_tool(tool: str) -> tuple[str | None, str | None]:
    """Return (version, reason) for a diagnostic tool; reason is set when absent."""
    if tool == "cuda_events":
        if torch is None:
            return None, "torch not installed"
        if not torch.cuda.is_available():
            return None, "torch reports CUDA unavailable"
        return getattr(torch, "__version__", "unknown"), None

    executable = {"nsys": "nsys", "ncu": "ncu"}.get(tool)
    if executable is None:
        return None, f"unknown diagnostic tool: {tool}"
    if shutil.which(executable) is None:
        return None, f"{tool} not found on PATH"
    try:
        result = subprocess.run(
            [executable, "--version"], capture_output=True, text=True, check=False
        )
    except OSError as exc:
        return None, f"{tool} not runnable: {exc}"
    text = (result.stdout or result.stderr).strip()
    return (text.splitlines()[0] if text else "unknown"), None


def run_class_for(tool: str) -> str:
    return "profiling" if tool == "ncu" else "timeline"


class DiagnosticStore:
    """Append-only JSONL store for DiagnosticReport @1."""

    def __init__(self, root: Path | str) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / "diagnostics.jsonl"

    def _load(self) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        reports: list[dict[str, Any]] = []
        with self.path.open("r", encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if line:
                    reports.append(json.loads(line))
        return reports

    def all(self) -> list[dict[str, Any]]:
        return self._load()

    def get(self, diag_id: str) -> dict[str, Any] | None:
        for report in self._load():
            if report["diag_id"] == diag_id:
                return report
        return None

    def append(self, report: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        validate_diagnostic_report(report)
        for existing in self._load():
            if existing["diag_id"] == report["diag_id"]:
                return existing, False
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(canonical_json(report))
            handle.write("\n")
        return report, True
