"""Sampling component @1: deterministic temperature/top-k/top-p distribution filter."""

from __future__ import annotations

from typing import Any

from .distributions import generate_values, require_torch

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None

REFERENCE_ID = "reference_sampling_torch@1"
DTYPE_TOLERANCES = {
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {
        "shape_id": "sample_greedy",
        "B": 2,
        "V": 32,
        "temperature": 1.0,
        "top_k": 1,
        "top_p": 1.0,
    },
    {
        "shape_id": "sample_topk",
        "B": 4,
        "V": 128,
        "temperature": 1.0,
        "top_k": 8,
        "top_p": 1.0,
    },
    {
        "shape_id": "sample_topp",
        "B": 4,
        "V": 512,
        "temperature": 0.8,
        "top_k": 0,
        "top_p": 0.9,
    },
    {
        "shape_id": "sample_mixed",
        "B": 8,
        "V": 1024,
        "temperature": 1.2,
        "top_k": 32,
        "top_p": 0.85,
    },
    {
        "shape_id": "sample_large",
        "B": 4,
        "V": 4096,
        "temperature": 0.7,
        "top_k": 64,
        "top_p": 0.95,
    },
]


def generate_sampling_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
) -> tuple[Any]:
    logits = generate_values(
        distribution, (shape["B"], shape["V"]), seed, dtype
    )
    return (logits,)


def reference_sampling(
    logits,
    *,
    temperature: float = 1.0,
    top_k: int = 0,
    top_p: float = 1.0,
):
    """FP32 softmax/temperature/top-k/top-p filter, cast back to input dtype."""
    require_torch()
    with torch.no_grad():
        probs = torch.softmax(logits.float() / float(temperature), dim=-1)
        vocab = probs.shape[-1]
        keep = torch.ones_like(probs, dtype=torch.bool)
        sorted_probs = None
        if top_k and 0 < top_k < vocab:
            sorted_probs, _ = torch.sort(probs, dim=-1, descending=True)
            kth = sorted_probs[..., top_k - 1 : top_k]
            keep &= probs >= kth
        if top_p is not None and top_p < 1.0:
            if sorted_probs is None:
                sorted_probs, _ = torch.sort(probs, dim=-1, descending=True)
            cdf = torch.cumsum(sorted_probs, dim=-1)
            reached = cdf >= float(top_p)
            idx = torch.argmax(reached.to(torch.int8), dim=-1, keepdim=True)
            threshold = torch.gather(sorted_probs, -1, idx)
            keep &= probs >= threshold
        filtered = torch.where(keep, probs, torch.zeros_like(probs))
        out = filtered / filtered.sum(dim=-1, keepdim=True)
    return out.to(logits.dtype)


def sampling_call_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {
        "temperature": float(shape["temperature"]),
        "top_k": int(shape["top_k"]),
        "top_p": float(shape["top_p"]),
    }
