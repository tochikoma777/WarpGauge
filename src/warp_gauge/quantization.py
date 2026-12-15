"""Quantization component @1: INT8 symmetric per-tensor dynamic W8A8 GEMM."""

from __future__ import annotations

from typing import Any

from .distributions import generate_values, require_torch

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None

REFERENCE_ID = "reference_quant_gemm_torch@1"
DTYPE_TOLERANCES = {
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {"shape_id": "quant_min", "M": 3, "N": 4, "K": 6},
    {"shape_id": "quant_odd", "M": 15, "N": 21, "K": 27},
    {"shape_id": "quant_base", "M": 320, "N": 448, "K": 384},
    {"shape_id": "quant_wide", "M": 192, "N": 1536, "K": 576},
    {"shape_id": "quant_large", "M": 640, "N": 896, "K": 448},
]


def generate_quantization_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
) -> tuple[Any, Any]:
    a = generate_values(distribution, (shape["M"], shape["K"]), seed, dtype)
    b = generate_values(distribution, (shape["K"], shape["N"]), seed + 1, dtype)
    return a, b


def _quantize_tensor(values, scale):
    safe_scale = torch.where(scale > 0, scale, torch.ones_like(scale))
    scaled = values / safe_scale
    rounded = torch.round(scaled)
    clamped = rounded.clamp(-127.0, 127.0)
    return torch.where(scale > 0, clamped, torch.zeros_like(clamped))


def reference_quant_gemm(a, b):
    """Quantization math reference in fp32 (symmetric per-tensor W8A8)."""
    require_torch()
    previous = torch.backends.cuda.matmul.allow_tf32
    torch.backends.cuda.matmul.allow_tf32 = False
    try:
        with torch.no_grad():
            af = a.float()
            bf = b.float()
            scale_a = af.abs().max() / 127.0
            scale_b = bf.abs().max() / 127.0
            q_a = _quantize_tensor(af, scale_a)
            q_b = _quantize_tensor(bf, scale_b)
            out = torch.mm(q_a * scale_a, q_b * scale_b)
    finally:
        torch.backends.cuda.matmul.allow_tf32 = previous
    return out.to(a.dtype)


def quantization_call_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {}
