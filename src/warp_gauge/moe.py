"""MoE component @1: top-k routing with weighted expert accumulation (no capacity drop)."""

from __future__ import annotations

from typing import Any

from .distributions import generate_values, require_torch

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None

REFERENCE_ID = "reference_moe_torch@1"
DTYPE_TOLERANCES = {
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {"shape_id": "moe_min", "T": 2, "H": 16, "E": 2, "k": 1},
    {"shape_id": "moe_odd", "T": 17, "H": 48, "E": 4, "k": 1},
    {"shape_id": "moe_base", "T": 128, "H": 512, "E": 8, "k": 2},
    {"shape_id": "moe_wide", "T": 64, "H": 1024, "E": 16, "k": 2},
    {"shape_id": "moe_large", "T": 256, "H": 768, "E": 8, "k": 2},
]


def generate_moe_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
) -> tuple[Any, Any, Any]:
    t, h, e = shape["T"], shape["H"], shape["E"]
    x = generate_values(distribution, (t, h), seed, dtype)
    router_weight = generate_values(distribution, (h, e), seed + 1, dtype)
    expert_weights = generate_values(distribution, (e, h, h), seed + 2, dtype)
    return x, router_weight, expert_weights


def reference_moe(x, router_weight, expert_weights, *, k: int = 1):
    """FP32 routing + weighted expert accumulation, cast back to the input dtype."""
    require_torch()
    previous = torch.backends.cuda.matmul.allow_tf32
    torch.backends.cuda.matmul.allow_tf32 = False
    try:
        with torch.no_grad():
            xf = x.float()
            router = router_weight.float()
            experts = expert_weights.float()
            logits = torch.mm(xf, router)
            probs = torch.softmax(logits, dim=-1)
            sorted_probs, sorted_idx = torch.sort(
                probs, dim=-1, descending=True, stable=True
            )
            top_probs = sorted_probs[:, :k]
            top_idx = sorted_idx[:, :k]
            weights = top_probs / top_probs.sum(dim=-1, keepdim=True)
            out = torch.zeros(
                (xf.shape[0], experts.shape[2]),
                dtype=torch.float32,
                device=xf.device,
            )
            for expert_index in range(experts.shape[0]):
                mask = top_idx == expert_index
                if not bool(mask.any().item()):
                    continue
                weight = (weights * mask).sum(dim=-1)
                out = out + weight[:, None] * torch.mm(xf, experts[expert_index])
    finally:
        torch.backends.cuda.matmul.allow_tf32 = previous
    return out.to(x.dtype)


def moe_call_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {"k": int(shape["k"])}
