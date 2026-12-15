"""Fused GEMM component @1: bias + GELU(tanh) epilogue reference."""

from __future__ import annotations

from typing import Any

from .distributions import generate_values, require_torch

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
    import torch.nn.functional as F
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None
    F = None

REFERENCE_ID = "reference_fused_gemm_torch@1"
DTYPE_TOLERANCES = {
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {"shape_id": "fused_min", "M": 2, "N": 3, "K": 5},
    {"shape_id": "fused_odd", "M": 13, "N": 29, "K": 31},
    {"shape_id": "fused_base", "M": 384, "N": 384, "K": 384},
    {"shape_id": "fused_wide", "M": 256, "N": 1792, "K": 640},
    {"shape_id": "fused_large", "M": 768, "N": 1024, "K": 512},
]


def generate_fused_gemm_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
) -> tuple[Any, Any, Any]:
    a = generate_values(
        distribution, (shape["M"], shape["K"]), seed, dtype
    )
    b = generate_values(
        distribution, (shape["K"], shape["N"]), seed + 1, dtype
    )
    bias = generate_values(distribution, (shape["N"],), seed + 2, dtype)
    return a, b, bias


def reference_fused_gemm(a, b, bias):
    """FP32 mm + bias + GELU(tanh), cast back to the candidate dtype."""
    require_torch()
    previous = torch.backends.cuda.matmul.allow_tf32
    torch.backends.cuda.matmul.allow_tf32 = False
    try:
        with torch.no_grad():
            out = torch.mm(a.float(), b.float()) + bias.float()
            out = F.gelu(out, approximate="tanh")
    finally:
        torch.backends.cuda.matmul.allow_tf32 = previous
    return out.to(a.dtype)


def fused_gemm_call_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {}
