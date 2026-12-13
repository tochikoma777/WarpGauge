"""GEMM component @1: shape matrix, inputs and the torch.mm reference."""

from __future__ import annotations

from typing import Any

from .distributions import generate_values, require_torch

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None

REFERENCE_ID = "reference_gemm_torch_mm@1"
DTYPE_TOLERANCES = {
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {"shape_id": "gemm_min", "M": 1, "N": 1, "K": 1},
    {"shape_id": "gemm_odd", "M": 17, "N": 19, "K": 23},
    {"shape_id": "gemm_base", "M": 512, "N": 512, "K": 512},
    {"shape_id": "gemm_large", "M": 2048, "N": 2048, "K": 2048},
    {"shape_id": "gemm_max", "M": 4096, "N": 4096, "K": 4096},
]


def generate_gemm_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
) -> tuple[Any, Any]:
    """Public wrapper used by the correctness gate and measurement protocol."""
    a = generate_values(distribution, (shape["M"], shape["K"]), seed, dtype)
    b = generate_values(distribution, (shape["K"], shape["N"]), seed + 1, dtype)
    return a, b


def reference_gemm(a, b):
    """torch.mm in fp32 with TF32 disabled, cast back to the candidate dtype."""
    require_torch()
    previous = torch.backends.cuda.matmul.allow_tf32
    torch.backends.cuda.matmul.allow_tf32 = False
    try:
        with torch.no_grad():
            out = torch.mm(a.float(), b.float())
    finally:
        torch.backends.cuda.matmul.allow_tf32 = previous
    return out.to(a.dtype)


def gemm_call_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {}
