"""RoPE component @1: split-half rotary position embedding reference."""

from __future__ import annotations

from typing import Any

from .distributions import generate_values, require_torch

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None

REFERENCE_ID = "reference_rope_torch@1"
BASE = 10000.0
DTYPE_TOLERANCES = {
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {"shape_id": "rope_min", "shape": [1, 1, 1, 64]},
    {"shape_id": "rope_odd", "shape": [2, 4, 17, 96]},
    {"shape_id": "rope_base", "shape": [2, 8, 128, 64]},
    {"shape_id": "rope_llama", "shape": [4, 32, 512, 128]},
    {"shape_id": "rope_large", "shape": [2, 16, 1024, 128]},
]


def generate_rope_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
) -> tuple[Any]:
    x = generate_values(distribution, tuple(shape["shape"]), seed, dtype)
    return (x,)


def reference_rope(x):
    """Split-half RoPE in fp32 with base 10000 and positions 0..L-1."""
    require_torch()
    with torch.no_grad():
        length = x.shape[-2]
        dim = x.shape[-1]
        half = dim // 2
        frequencies = 1.0 / (
            BASE
            ** (
                torch.arange(0, dim, 2, device=x.device, dtype=torch.float32)
                / dim
            )
        )
        positions = torch.arange(length, device=x.device, dtype=torch.float32)
        angles = torch.outer(positions, frequencies)
        cos = torch.cos(angles)[None, None, :, :]
        sin = torch.sin(angles)[None, None, :, :]
        xf = x.float()
        x1 = xf[..., :half]
        x2 = xf[..., half:]
        out = torch.cat((x1 * cos - x2 * sin, x2 * cos + x1 * sin), dim=-1)
    return out.to(x.dtype)


def rope_call_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {}
