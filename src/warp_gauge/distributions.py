"""Deterministic input distributions shared by every component gate."""

from __future__ import annotations

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None

DISTRIBUTIONS = [
    "normal",
    "large_magnitude",
    "near_zero",
    "negative",
    "nonuniform",
    "boundary_values",
]
BOUNDARY_VALUES = [-8.0, -1.0, -(2.0**-10), 0.0, 2.0**-10, 1.0, 8.0]


def require_torch() -> None:
    if torch is None:
        raise RuntimeError("torch is required for the correctness gate")


def torch_dtype(name: str):
    require_torch()
    return {"fp32": torch.float32, "fp16": torch.float16, "bf16": torch.bfloat16}[name]


def device() -> str:
    require_torch()
    return "cuda" if torch.cuda.is_available() else "cpu"


def generator(seed: int):
    require_torch()
    gen = torch.Generator(device=device())
    gen.manual_seed(seed)
    return gen


def generate_values(distribution: str, shape: tuple[int, ...], seed: int, dtype: str):
    """Generate one tensor from a fixed distribution and seed."""
    require_torch()
    gen = generator(seed)
    where = device()
    count = 1
    for dim in shape:
        count *= dim
    if distribution == "normal":
        values = torch.randn(shape, generator=gen, device=where)
    elif distribution == "large_magnitude":
        values = torch.randn(shape, generator=gen, device=where) * 4.0
    elif distribution == "near_zero":
        values = torch.randn(shape, generator=gen, device=where) * 1e-3
    elif distribution == "negative":
        values = -torch.randn(shape, generator=gen, device=where).abs() - 1e-3
    elif distribution == "nonuniform":
        base = torch.randn(shape, generator=gen, device=where)
        flat = base.reshape(-1)
        indices = torch.arange(count, device=where)
        mixed = torch.where(indices % 2 == 0, flat * 0.5 - 4.0, flat * 2.0 + 4.0)
        values = mixed.reshape(shape)
    elif distribution == "boundary_values":
        cycle = torch.tensor(BOUNDARY_VALUES, device=where, dtype=torch.float32)
        indices = torch.arange(count, device=where) % len(BOUNDARY_VALUES)
        values = cycle[indices].reshape(shape)
    else:
        raise ValueError(f"unknown distribution: {distribution}")
    return values.to(torch_dtype(dtype))
