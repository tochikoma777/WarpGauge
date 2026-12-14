"""Activation component @1: shape matrix, inputs and the torch SiLU reference."""

from __future__ import annotations

from typing import Any

from .distributions import generate_values, require_torch

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
    import torch.nn.functional as F
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None
    F = None

REFERENCE_ID = "reference_activation_silu_torch@1"
DTYPE_TOLERANCES = {
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {"shape_id": "act_1d_odd", "shape": [4097]},
    {"shape_id": "act_2d_odd", "shape": [17, 513]},
    {"shape_id": "act_3d_odd", "shape": [2, 33, 129]},
    {"shape_id": "act_4d_base", "shape": [2, 8, 128, 64]},
    {"shape_id": "act_4d_large", "shape": [4, 16, 512, 128]},
]


def generate_activation_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
) -> tuple[Any]:
    """Public wrapper used by the correctness gate and measurement protocol."""
    x = generate_values(distribution, tuple(shape["shape"]), seed, dtype)
    return (x,)


def reference_silu(x):
    """SiLU computed in fp32 and cast back to the candidate dtype."""
    require_torch()
    with torch.no_grad():
        return F.silu(x.float()).to(x.dtype)


def activation_call_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {}
