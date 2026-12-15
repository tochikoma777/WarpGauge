"""KV cache component @1: out-of-place contiguous cache append."""

from __future__ import annotations

from typing import Any

from .distributions import generate_values, require_torch

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None

REFERENCE_ID = "reference_kv_cache_copy_torch@1"
DTYPE_TOLERANCES = {
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {"shape_id": "kv_min", "B": 1, "Hkv": 1, "capacity": 8, "L_new": 1, "D": 64, "offset": 0},
    {"shape_id": "kv_odd", "B": 2, "Hkv": 4, "capacity": 33, "L_new": 7, "D": 64, "offset": 5},
    {"shape_id": "kv_decode", "B": 1, "Hkv": 8, "capacity": 256, "L_new": 1, "D": 128, "offset": 17},
    {"shape_id": "kv_base", "B": 2, "Hkv": 8, "capacity": 1024, "L_new": 64, "D": 128, "offset": 128},
    {"shape_id": "kv_large", "B": 4, "Hkv": 8, "capacity": 1024, "L_new": 128, "D": 128, "offset": 256},
]


def generate_kv_cache_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
) -> tuple[Any, Any, Any, Any]:
    """Deterministic cache / new-value tensors from the shared distributions."""
    b, hkv = shape["B"], shape["Hkv"]
    capacity, length, dim = shape["capacity"], shape["L_new"], shape["D"]
    cache_k = generate_values(
        distribution, (b, hkv, capacity, dim), seed, dtype
    )
    cache_v = generate_values(
        distribution, (b, hkv, capacity, dim), seed + 1, dtype
    )
    k_new = generate_values(
        distribution, (b, hkv, length, dim), seed + 2, dtype
    )
    v_new = generate_values(
        distribution, (b, hkv, length, dim), seed + 3, dtype
    )
    return cache_k, cache_v, k_new, v_new


def reference_kv_cache_copy(
    cache_k, cache_v, k_new, v_new, *, offset: int = 0
):
    """FP32 copy / slice append, cast back to the input dtype without mutating inputs."""
    require_torch()
    capacity = cache_k.shape[2]
    length = k_new.shape[2]
    if offset < 0 or offset + length > capacity:
        raise ValueError("cache append range exceeds capacity")
    with torch.no_grad():
        out_k = cache_k.float().clone()
        out_v = cache_v.float().clone()
        out_k[:, :, offset : offset + length, :] = k_new.float()
        out_v[:, :, offset : offset + length, :] = v_new.float()
    return out_k.to(cache_k.dtype), out_v.to(cache_v.dtype)


def kv_cache_call_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {"offset": int(shape["offset"])}
