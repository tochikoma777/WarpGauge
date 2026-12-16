"""Diagnostic timeline capture, minimal rule library and append-only store."""

from __future__ import annotations

import csv
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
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
NSIGHT_LOW_COMPUTE_THRESHOLD_PCT = 60.0
NSIGHT_LOW_MEMORY_THRESHOLD_PCT = 60.0
NSIGHT_LOW_OCCUPANCY_THRESHOLD_PCT = 30.0
NSIGHT_TIMEOUT_SECONDS = 120

_NSIGHT_DRIVER_SCRIPT = '''\
import json
import sys
import time

import torch

from warp_gauge.adapters import adapter_invoke
from warp_gauge.components import get_component

config = json.loads(open(sys.argv[1], "r", encoding="utf-8").read())
spec = get_component(config["component"])
inputs = spec.generate(
    config["shape"], config["distribution"], config["seed"], config["dtype"]
)
call_kwargs = spec.call_kwargs(config["shape"])
invoke = adapter_invoke(config["adapter_version"])
for _ in range(int(config["warmup"])):
    invoke(*inputs, **call_kwargs)
torch.cuda.synchronize()
tool = config["tool"]
if tool == "ncu":
    torch.cuda.cudart().cudaProfilerStart()
    invoke(*inputs, **call_kwargs)
    torch.cuda.synchronize()
    torch.cuda.cudart().cudaProfilerStop()
    print("WARPGauge_DRIVER_JSON=" + json.dumps({"profiled_launches": 1}))
else:
    torch.cuda.cudart().cudaProfilerStart()
    started = time.perf_counter()
    for _ in range(int(config["iterations"])):
        invoke(*inputs, **call_kwargs)
    torch.cuda.synchronize()
    wall_ms = (time.perf_counter() - started) * 1000.0
    torch.cuda.cudart().cudaProfilerStop()
    print(
        "WARPGauge_DRIVER_JSON="
        + json.dumps(
            {
                "wall_ms": wall_ms,
                "iterations": int(config["iterations"]),
                "warmup": int(config["warmup"]),
            }
        )
    )
'''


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

    hits.extend(_evaluate_nsight_rule_hits(metrics))
    return hits


def _evaluate_nsight_rule_hits(metrics: dict[str, Any]) -> list[dict[str, Any]]:
    """Rule hits for Nsight Compute counters; only emitted when metric present."""
    hits: list[dict[str, Any]] = []
    rules = (
        (
            "sm_throughput",
            "compute_sm_throughput_pct",
            NSIGHT_LOW_COMPUTE_THRESHOLD_PCT,
            "below",
            "metrics.compute_sm_throughput_pct",
            "Compute (SM) throughput",
        ),
        (
            "memory_throughput",
            "memory_throughput_pct",
            NSIGHT_LOW_MEMORY_THRESHOLD_PCT,
            "below",
            "metrics.memory_throughput_pct",
            "Memory throughput",
        ),
        (
            "achieved_occupancy",
            "achieved_occupancy_pct",
            NSIGHT_LOW_OCCUPANCY_THRESHOLD_PCT,
            "below",
            "metrics.achieved_occupancy_pct",
            "Achieved occupancy",
        ),
    )
    for rule_id, key, threshold, direction, evidence, label in rules:
        value = metrics.get(key)
        if not isinstance(value, (int, float)) or isinstance(value, bool):
            continue
        matched = value < threshold if direction == "below" else value > threshold
        hits.append(
            _rule_hit(
                rule_id,
                status="matched" if matched else "not_matched",
                message=(
                    f"{label} {value:.2f}% "
                    f"{'below' if matched else 'at or above'} "
                    f"threshold {threshold:.0f}%"
                ),
                evidence_refs=[evidence, "diagnostic_report.json"],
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
        duration = metrics.get("duration_ms")
        if isinstance(duration, (int, float)) and not isinstance(duration, bool):
            matched = [hit["rule_id"] for hit in hits if hit["status"] == "matched"]
            suffix = f"; matched: {', '.join(matched)}" if matched else "; no rule matched"
            return (
                f"kernel {metrics.get('kernel_name', 'unknown')} duration "
                f"{duration:.4f} ms; compute "
                f"{metrics.get('compute_sm_throughput_pct', 'n/a')}%; "
                f"memory {metrics.get('memory_throughput_pct', 'n/a')}%{suffix}"
            )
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


def _resolve_executable(tool: str) -> str | None:
    executable = {"nsys": "nsys", "ncu": "ncu"}.get(tool)
    if executable is None:
        return None
    found = shutil.which(executable)
    if found:
        return found
    fallback = Path.home() / ".local" / "bin" / executable
    if fallback.is_file() and os.access(fallback, os.X_OK):
        return str(fallback)
    return None


def probe_tool(tool: str) -> tuple[str | None, str | None]:
    """Return (version, reason) for a diagnostic tool; reason is set when absent."""
    if tool == "cuda_events":
        if torch is None:
            return None, "torch not installed"
        if not torch.cuda.is_available():
            return None, "torch reports CUDA unavailable"
        return getattr(torch, "__version__", "unknown"), None

    if tool not in {"nsys", "ncu"}:
        return None, f"unknown diagnostic tool: {tool}"
    executable = _resolve_executable(tool)
    if executable is None:
        return None, f"{tool} not found on PATH"
    try:
        result = subprocess.run(
            [executable, "--version"], capture_output=True, text=True, check=False
        )
    except OSError as exc:
        return None, f"{tool} not runnable: {exc}"
    text = (result.stdout or result.stderr).strip()
    return (text.splitlines()[0] if text else "unknown"), None


def _parse_number(text: str) -> float | None:
    try:
        return float(text.replace(",", ""))
    except (TypeError, ValueError):
        return None


def parse_nsight_stats(text: str) -> dict[str, Any]:
    """Parse the ``cuda_gpu_kern_sum`` table from ``nsys profile --stats=true``."""
    lines = text.splitlines()
    start = None
    for index, line in enumerate(lines):
        if "cuda_gpu_kern_sum" in line:
            start = index
            break
    if start is None:
        return {"kernels": [], "kernel_count": 0, "kernel_ms_total": 0.0}
    rows: list[dict[str, Any]] = []
    header_index = None
    for index in range(start, len(lines)):
        if "Time (%)" in lines[index] and "Total Time (ns)" in lines[index]:
            header_index = index
            break
    if header_index is None:
        return {"kernels": [], "kernel_count": 0, "kernel_ms_total": 0.0}
    for line in lines[header_index + 2 :]:
        stripped = line.strip()
        if not stripped:
            if rows:
                break
            continue
        if stripped.startswith("["):
            break
        if stripped.startswith("-"):
            continue
        parts = re.split(r"\s+", stripped, maxsplit=8)
        if len(parts) < 9:
            continue
        numbers = [_parse_number(part) for part in parts[:8]]
        if any(value is None for value in numbers):
            continue
        time_pct, total_ns, instances, avg_ns, med_ns, min_ns, max_ns, stddev_ns = numbers
        rows.append(
            {
                "name": parts[8],
                "time_pct": time_pct,
                "total_ns": total_ns,
                "instances": int(instances),
                "avg_ns": avg_ns,
                "med_ns": med_ns,
                "min_ns": min_ns,
                "max_ns": max_ns,
                "stddev_ns": stddev_ns,
            }
        )
    total_ns = sum(row["total_ns"] for row in rows)
    dominant = max(rows, key=lambda row: row["total_ns"]) if rows else None
    return {
        "kernels": rows,
        "kernel_count": sum(row["instances"] for row in rows),
        "kernel_ms_total": round(total_ns / 1e6, 6),
        "kernel_ms_median": (
            round(dominant["med_ns"] / 1e6, 6) if dominant else None
        ),
        "dominant_kernel": dominant["name"] if dominant else None,
    }


_NCU_METRIC_KEYS = {
    "Duration": "duration_ns",
    "Memory Throughput": "memory_throughput_pct",
    "DRAM Throughput": "dram_throughput_pct",
    "L1/TEX Cache Throughput": "l1_tex_throughput_pct",
    "L2 Cache Throughput": "l2_throughput_pct",
    "Compute (SM) Throughput": "compute_sm_throughput_pct",
    "Achieved Occupancy": "achieved_occupancy_pct",
    "Registers Per Thread": "registers_per_thread",
    "Dynamic Shared Memory Per Block": "dynamic_shared_memory_bytes",
    "SM Frequency": "sm_frequency_hz",
    "DRAM Frequency": "dram_frequency_hz",
    "Elapsed Cycles": "elapsed_cycles",
}
_NCU_STRING_METRICS = {"Kernel Name", "Block Size", "Grid Size", "CC"}


def parse_ncu_csv(text: str) -> dict[str, Any]:
    """Parse ``ncu --csv`` metric rows into flat DiagnosticReport metrics."""
    lines = text.splitlines()
    header_index = None
    for index, line in enumerate(lines):
        if line.startswith('"ID"') and "Metric Name" in line:
            header_index = index
            break
    if header_index is None:
        return {"metrics": {}, "row_count": 0}
    reader = csv.reader(lines[header_index:])
    try:
        header = next(reader)
    except StopIteration:
        return {"metrics": {}, "row_count": 0}
    try:
        id_idx = header.index("Metric Name")
        value_idx = header.index("Metric Value")
        kernel_idx = header.index("Kernel Name")
    except ValueError:
        return {"metrics": {}, "row_count": 0}
    metrics: dict[str, Any] = {}
    row_count = 0
    for row in reader:
        if len(row) <= max(id_idx, value_idx, kernel_idx):
            continue
        row_count += 1
        kernel_name = row[kernel_idx].strip()
        if kernel_name and "kernel_name" not in metrics:
            metrics["kernel_name"] = kernel_name
        metric_name = row[id_idx].strip()
        value_text = row[value_idx].strip()
        if not metric_name or not value_text:
            continue
        if metric_name in _NSIGHT_KEYS_FOR_STRINGS:
            metrics[_NSIGHT_KEYS_FOR_STRINGS[metric_name]] = value_text
            continue
        key = _NCU_METRIC_KEYS.get(metric_name)
        if key is None:
            continue
        numeric = _parse_number(value_text)
        if numeric is not None:
            metrics[key] = numeric
    if "duration_ns" in metrics:
        metrics["duration_ms"] = round(metrics["duration_ns"] / 1e6, 6)
    if "sm_frequency_hz" in metrics:
        metrics["sm_frequency_mhz"] = round(metrics["sm_frequency_hz"] / 1e6, 3)
    if "dram_frequency_hz" in metrics:
        metrics["dram_frequency_mhz"] = round(metrics["dram_frequency_hz"] / 1e6, 3)
    return {"metrics": metrics, "row_count": row_count}


_NSIGHT_KEYS_FOR_STRINGS = {
    "Kernel Name": "kernel_name",
    "Block Size": "block_size",
    "Grid Size": "grid_size",
    "CC": "compute_capability",
}


def _driver_summary(text: str) -> dict[str, Any]:
    marker = "WARPGauge_DRIVER_JSON="
    for line in text.splitlines():
        position = line.find(marker)
        if position >= 0:
            try:
                return json.loads(line[position + len(marker) :])
            except json.JSONDecodeError:
                return {}
    return {}


def capture_nsight(
    tool: str,
    *,
    adapter_version: str,
    component: str,
    shape: dict[str, Any],
    dtype: str,
    seed: int,
    distribution: str,
    iterations: int,
    warmup: int,
    work_dir: Path | str,
    timeout: int = NSIGHT_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """Invoke nsys/ncu on the adapter and parse real profiler output.

    Never invents metrics: missing tool, permission denial, timeout, non-zero
    exit or unparseable output all return ``available=False`` with a reason.
    """
    if tool not in {"nsys", "ncu"}:
        raise ValueError(f"unsupported nsight tool: {tool}")
    work = Path(work_dir)
    work.mkdir(parents=True, exist_ok=True)
    version, reason = probe_tool(tool)
    if reason is not None:
        metrics: dict[str, Any] = {"tool_available": False}
        if tool == "ncu":
            metrics["counter_permissions"] = "not_available"
        return {
            "available": False,
            "version": version or "not_installed",
            "reason": reason,
            "metrics": metrics,
            "raw_output": "",
        }
    executable = _resolve_executable(tool)
    if executable is None:
        return {
            "available": False,
            "version": version or "not_installed",
            "reason": f"{tool} not found on PATH or ~/.local/bin",
            "metrics": {"tool_available": False},
            "raw_output": "",
        }
    config = {
        "tool": tool,
        "adapter_version": adapter_version,
        "component": component,
        "shape": shape,
        "dtype": dtype,
        "seed": seed,
        "distribution": distribution,
        "iterations": iterations,
        "warmup": warmup,
    }
    config_path = work / f"{tool}_driver.json"
    driver_path = work / f"{tool}_driver.py"
    config_path.write_text(json.dumps(config), encoding="utf-8")
    driver_path.write_text(_NSIGHT_DRIVER_SCRIPT, encoding="utf-8")
    env = dict(os.environ)
    src_root = str(Path(__file__).resolve().parent.parent)
    existing = env.get("PYTHONPATH")
    env["PYTHONPATH"] = src_root if not existing else src_root + os.pathsep + existing
    if tool == "nsys":
        report_base = work / "nsight"
        command = [
            executable,
            "profile",
            "--trace=cuda",
            "--capture-range=cudaProfilerApi",
            "--capture-range-end=stop",
            "--stats=true",
            "--force-overwrite=true",
            "-o",
            str(report_base),
            sys.executable,
            str(driver_path),
            str(config_path),
        ]
    else:
        command = [
            executable,
            "--target-processes",
            "all",
            "--profile-from-start",
            "off",
            "--launch-count",
            "1",
            "--set",
            "basic",
            "--csv",
            sys.executable,
            str(driver_path),
            str(config_path),
        ]
    base_metrics: dict[str, Any] = {"tool_available": True}
    if tool == "ncu":
        base_metrics["counter_permissions"] = "unknown"
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return {
            "available": False,
            "version": version or "unknown",
            "reason": f"{tool} timed out after {timeout}s",
            "metrics": base_metrics,
            "raw_output": "",
        }
    except OSError as exc:
        return {
            "available": False,
            "version": version or "unknown",
            "reason": f"{tool} not runnable: {exc}",
            "metrics": base_metrics,
            "raw_output": "",
        }
    raw = (result.stdout or "") + (result.stderr or "")
    if result.returncode != 0:
        if "ERR_NVGPUCTRPERM" in raw or "permission" in raw.lower():
            base_metrics["counter_permissions"] = "denied"
            failure_reason = f"{tool} counter permissions denied (ERR_NVGPUCTRPERM)"
        else:
            failure_reason = f"{tool} exited with code {result.returncode}"
        return {
            "available": False,
            "version": version or "unknown",
            "reason": failure_reason,
            "metrics": base_metrics,
            "raw_output": raw,
        }
    if tool == "nsys":
        parsed = parse_nsight_stats(raw)
        driver = _driver_summary(raw)
        if not parsed["kernels"] or "wall_ms" not in driver:
            return {
                "available": False,
                "version": version or "unknown",
                "reason": "nsys output could not be parsed",
                "metrics": base_metrics,
                "raw_output": raw,
            }
        wall_ms = float(driver["wall_ms"])
        iterations_run = int(driver.get("iterations", iterations))
        kernel_ms_total = float(parsed["kernel_ms_total"])
        overhead_total = max(0.0, wall_ms - kernel_ms_total)
        share = min(1.0, kernel_ms_total / wall_ms) if wall_ms > 0 else None
        metrics = {
            **base_metrics,
            "dominant_kernel": parsed["dominant_kernel"],
            "kernel_count": parsed["kernel_count"],
            "kernel_ms_total": round(kernel_ms_total, 6),
            "kernel_ms_median": parsed["kernel_ms_median"],
            "kernel_time_share": round(share, 6) if share is not None else None,
            "launch_overhead_ms_per_iteration": (
                round(overhead_total / iterations_run, 6)
                if iterations_run > 0
                else None
            ),
            "launch_overhead_ratio": (
                round(overhead_total / wall_ms, 6) if wall_ms > 0 else None
            ),
            "window_ms": round(wall_ms, 6),
            "iterations": iterations_run,
            "warmup_iterations": int(driver.get("warmup", warmup)),
        }
        window_filter = {
            "kind": "post_warmup",
            "tool": "nsys",
            "trace": "cuda",
            "stats": "cuda_gpu_kern_sum",
            "warmup_iterations": warmup,
            "iteration_start": 0,
            "iteration_end": iterations_run - 1,
        }
        samples = [
            {
                "iteration": index,
                "kernel_ms": round(row["med_ns"] / 1e6, 6),
                "instances": row["instances"],
                "name": row["name"],
            }
            for index, row in enumerate(parsed["kernels"])
        ]
        artifact = {
            "tool": "nsys",
            "version": version,
            "window_filter": window_filter,
            "metrics": metrics,
            "kernels": parsed["kernels"],
            "driver": driver,
        }
        return {
            "available": True,
            "version": version or "unknown",
            "reason": None,
            "metrics": metrics,
            "window_filter": window_filter,
            "samples": samples,
            "artifact_path": "timeline.json",
            "artifact": artifact,
            "raw_output": raw,
        }
    parsed_ncu = parse_ncu_csv(raw)
    ncu_metrics = parsed_ncu["metrics"]
    if not ncu_metrics or "duration_ns" not in ncu_metrics:
        return {
            "available": False,
            "version": version or "unknown",
            "reason": "ncu output could not be parsed",
            "metrics": base_metrics,
            "raw_output": raw,
        }
    metrics = {
        **base_metrics,
        "counter_permissions": "available",
        **ncu_metrics,
    }
    window_filter = {
        "kind": "profiled_launch",
        "tool": "ncu",
        "set": "basic",
        "calibration": "basic",
        "launch_count": 1,
        "profile_from_start": "off",
        "kernel_name": ncu_metrics.get("kernel_name"),
    }
    samples = [
        {
            "iteration": 0,
            "duration_ms": ncu_metrics["duration_ms"],
            "kernel_name": ncu_metrics.get("kernel_name"),
        }
    ]
    artifact = {
        "tool": "ncu",
        "version": version,
        "window_filter": window_filter,
        "metrics": metrics,
        "csv_rows": parsed_ncu["row_count"],
    }
    return {
        "available": True,
        "version": version or "unknown",
        "reason": None,
        "metrics": metrics,
        "window_filter": window_filter,
        "samples": samples,
        "artifact_path": "profile.json",
        "artifact": artifact,
        "raw_output": raw,
    }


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
