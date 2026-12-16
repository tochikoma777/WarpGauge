"""Fixed-protocol measurement sessions (attention / gemm / activation warm_v1)."""

from __future__ import annotations

import hashlib
import math
import statistics
from typing import Any, Callable

from .canonical import content_id
from .components import get_component
from .manifest import implementation_id

try:
    import torch
except Exception:  # pragma: no cover
    torch = None

WARMUP_ITERATIONS = 25
SAMPLE_ITERATIONS = 100
ROUND_COUNT = 5

_PROTOCOL_FIELDS = {
    "timing_method": "cuda_events",
    "warmup_iterations": WARMUP_ITERATIONS,
    "sample_iterations": SAMPLE_ITERATIONS,
    "round_count": ROUND_COUNT,
    "session_count": 1,
    "cache_policy": "warm_cache",
    "clock_policy": "unlocked_recorded",
    "order_rotation": "left_rotate_by_impl_id",
    "statistics": ["median", "p95"],
    "confidence_interval": {
        "level": 0.95,
        "method": "round_bootstrap",
        "bootstrap_samples": 10000,
    },
}


def _protocol(version: str) -> dict[str, Any]:
    payload = {**_PROTOCOL_FIELDS, "protocol_version": version}
    payload["protocol_id"] = content_id(payload)
    return payload


def attention_warm_v1() -> dict[str, Any]:
    return _protocol("attention_warm_v1")


def gemm_warm_v1() -> dict[str, Any]:
    return _protocol("gemm_warm_v1")


def activation_warm_v1() -> dict[str, Any]:
    return _protocol("activation_warm_v1")


def norm_warm_v1() -> dict[str, Any]:
    return _protocol("norm_warm_v1")


def rope_warm_v1() -> dict[str, Any]:
    return _protocol("rope_warm_v1")


def fused_gemm_warm_v1() -> dict[str, Any]:
    return _protocol("fused_gemm_warm_v1")


def sampling_warm_v1() -> dict[str, Any]:
    return _protocol("sampling_warm_v1")


def sampling_v2_warm_v1() -> dict[str, Any]:
    return _protocol("sampling_v2_warm_v1")


def kv_cache_warm_v1() -> dict[str, Any]:
    return _protocol("kv_cache_warm_v1")


def quant_gemm_warm_v1() -> dict[str, Any]:
    return _protocol("quant_gemm_warm_v1")


def moe_warm_v1() -> dict[str, Any]:
    return _protocol("moe_warm_v1")


def protocol_for(component: str) -> dict[str, Any]:
    return _protocol(get_component(component).protocol_version)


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


def round_summary(samples: list[dict[str, Any]]) -> dict[str, Any]:
    grouped: dict[int, list[float]] = {}
    for sample in samples:
        grouped.setdefault(int(sample.get("round", 0)), []).append(
            float(sample["elapsed_ms"])
        )
    medians = [statistics.median(values) for values in grouped.values()]
    p95s = [_percentile(values, 0.95) for values in grouped.values()]
    return {
        "round_medians": medians,
        "round_p95s": p95s,
        "median_of_round_medians": statistics.median(medians) if medians else None,
        "median_of_round_p95": statistics.median(p95s) if p95s else None,
        "sample_count": len(samples),
        "round_count": len(grouped),
    }


def _tensor_digest(tensor) -> str:
    raw = tensor.detach().contiguous().cpu().view(torch.uint8).numpy().tobytes()
    return hashlib.sha256(raw).hexdigest()


def input_trace_hash(
    inputs: tuple, shape: dict[str, Any], dtype: str, seed: int, names: tuple[str, ...]
) -> str:
    payload: dict[str, Any] = {"shape": shape, "dtype": dtype, "seed": seed}
    payload.update({name: _tensor_digest(tensor) for name, tensor in zip(names, inputs)})
    return content_id(payload)


def time_adapter(
    invoke: Callable,
    inputs: tuple,
    call_kwargs: dict[str, Any],
    *,
    warmup: int = WARMUP_ITERATIONS,
    samples: int = SAMPLE_ITERATIONS,
    round_index: int = 0,
) -> list[dict[str, Any]]:
    if torch is None or not torch.cuda.is_available():
        raise RuntimeError("CUDA is required for timing")
    for _ in range(warmup):
        invoke(*inputs, **call_kwargs)
    torch.cuda.synchronize()
    started = torch.cuda.Event(enable_timing=True)
    finished = torch.cuda.Event(enable_timing=True)
    recorded: list[dict[str, Any]] = []
    for iteration in range(samples):
        started.record()
        invoke(*inputs, **call_kwargs)
        finished.record()
        finished.synchronize()
        recorded.append(
            {
                "iteration": iteration,
                "elapsed_ms": started.elapsed_time(finished),
                "round": round_index,
            }
        )
    return recorded


def run_session(
    adapters: list[dict[str, Any]],
    *,
    component: str = "attention",
    shape: dict[str, Any],
    dtype: str,
    seed: int = 0,
    distribution: str = "normal",
    protocol: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run a fixed-input, rotated-order timing session for all adapters."""
    if torch is None or not torch.cuda.is_available():
        raise RuntimeError("CUDA is required for timing")
    spec = get_component(component)
    protocol = protocol or protocol_for(component)
    inputs = spec.generate(shape, distribution, seed, dtype)
    call_kwargs = spec.call_kwargs(shape)
    trace_hash = input_trace_hash(inputs, shape, dtype, seed, spec.input_names)

    ordered = sorted(adapters, key=lambda item: implementation_id(item["manifest"]))
    results: dict[str, dict[str, Any]] = {}
    for round_index in range(protocol["round_count"]):
        rotation = round_index % len(ordered)
        order = ordered[rotation:] + ordered[:rotation]
        for adapter in order:
            impl_id = implementation_id(adapter["manifest"])
            samples = time_adapter(
                adapter["invoke"],
                inputs,
                call_kwargs,
                warmup=protocol["warmup_iterations"],
                samples=protocol["sample_iterations"],
                round_index=round_index,
            )
            entry = results.setdefault(
                impl_id,
                {
                    "adapter_version": adapter["adapter_version"],
                    "manifest": adapter["manifest"],
                    "samples": [],
                },
            )
            entry["samples"].extend(samples)

    config_hash = content_id(
        {
            "component": component,
            "protocol_id": protocol["protocol_id"],
            "shape": shape,
            "dtype": dtype,
            "seed": seed,
            "distribution": distribution,
            "call_kwargs": call_kwargs,
            "impl_ids": sorted(results),
        }
    )
    for entry in results.values():
        entry["summary"] = round_summary(entry["samples"])
    return {
        "component": component,
        "protocol": protocol,
        "shape": shape,
        "dtype": dtype,
        "seed": seed,
        "distribution": distribution,
        "call_kwargs": call_kwargs,
        "input_trace_hash": trace_hash,
        "config_hash": config_hash,
        "results": results,
    }
