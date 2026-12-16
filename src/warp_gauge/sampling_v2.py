"""Sampling component v2: deterministic seed -> uniforms -> inverse-CDF sampling."""

from __future__ import annotations

from typing import Any

from .distributions import generate_values, generator, require_torch, torch_dtype

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None

REFERENCE_ID = "reference_sampling_v2_torch@1"
UNIFORM_SEED_OFFSET = 1_000_003
DTYPE_TOLERANCES = {
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {
        "shape_id": "sample_v2_min",
        "B": 1,
        "V": 16,
        "temperature": 1.0,
        "top_k": 0,
        "top_p": 1.0,
    },
    {
        "shape_id": "sample_v2_odd",
        "B": 3,
        "V": 33,
        "temperature": 0.9,
        "top_k": 5,
        "top_p": 1.0,
    },
    {
        "shape_id": "sample_v2_topk",
        "B": 5,
        "V": 257,
        "temperature": 1.1,
        "top_k": 8,
        "top_p": 1.0,
    },
    {
        "shape_id": "sample_v2_topp",
        "B": 4,
        "V": 768,
        "temperature": 0.8,
        "top_k": 0,
        "top_p": 0.9,
    },
    {
        "shape_id": "sample_v2_mixed",
        "B": 8,
        "V": 2048,
        "temperature": 1.2,
        "top_k": 32,
        "top_p": 0.85,
    },
]


def generate_sampling_v2_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
) -> tuple[Any, Any]:
    """Generate logits plus deterministic per-row uniforms from seed."""
    require_torch()
    logits = generate_values(
        distribution, (shape["B"], shape["V"]), seed, dtype
    )
    uniform_gen = generator(seed + UNIFORM_SEED_OFFSET)
    uniforms = torch.rand(
        (shape["B"],), generator=uniform_gen, device=logits.device
    ).to(torch_dtype(dtype))
    return (logits, uniforms)


def reference_sampling_v2(
    logits,
    uniforms,
    *,
    temperature: float = 1.0,
    top_k: int = 0,
    top_p: float = 1.0,
):
    """FP32 softmax/filter + inverse CDF using deterministic uniforms -> one-hot."""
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
            cdf_sorted = torch.cumsum(sorted_probs, dim=-1)
            reached = cdf_sorted >= float(top_p)
            threshold_index = torch.argmax(reached.to(torch.int8), dim=-1, keepdim=True)
            threshold = torch.gather(sorted_probs, -1, threshold_index)
            keep &= probs >= threshold
        filtered = torch.where(keep, probs, torch.zeros_like(probs))
        normalized = filtered / filtered.sum(dim=-1, keepdim=True)
        cdf = torch.cumsum(normalized, dim=-1)
        values = uniforms.float().reshape(-1, 1)
        selected = (cdf < values).sum(dim=-1).clamp(max=vocab - 1)
        # Handle logits rows that are not shaped exactly like B by flattening rows.
        if selected.shape[0] != normalized.shape[0]:
            raise ValueError("uniforms batch size does not match logits batch size")
        out = torch.zeros_like(normalized)
        out.scatter_(-1, selected.unsqueeze(-1), 1.0)
    return out.to(logits.dtype)


def sampling_v2_call_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {
        "temperature": float(shape["temperature"]),
        "top_k": int(shape["top_k"]),
        "top_p": float(shape["top_p"]),
    }
