"""Norm component @1: RMSNorm shape matrix, inputs and reference."""

from __future__ import annotations

from typing import Any

from .distributions import generate_values, require_torch

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None

REFERENCE_ID = "reference_norm_rmsnorm_torch@1"
EPS = 1e-5
DTYPE_TOLERANCES = {
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {"shape_id": "norm_min", "shape": [1, 1, 64]},
    {"shape_id": "norm_odd", "shape": [2, 17, 96]},
    {"shape_id": "norm_base", "shape": [2, 128, 512]},
    {"shape_id": "norm_llama", "shape": [4, 256, 2048]},
    {"shape_id": "norm_large", "shape": [2, 512, 4096]},
]


def generate_norm_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
) -> tuple[Any, Any]:
    dims = tuple(shape["shape"])
    x = generate_values(distribution, dims, seed, dtype)
    weight = generate_values(distribution, (dims[-1],), seed + 1, dtype)
    return x, weight


def reference_rmsnorm(x, weight):
    """RMSNorm in fp32 with eps=1e-5, cast back to the candidate dtype."""
    require_torch()
    with torch.no_grad():
        xf = x.float()
        wf = weight.float()
        mean_sq = xf.pow(2).mean(dim=-1, keepdim=True)
        out = xf * torch.rsqrt(mean_sq + EPS) * wf
    return out.to(x.dtype)


def norm_call_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {}
