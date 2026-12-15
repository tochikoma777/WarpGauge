"""Local Triton MoE adapter: top-k routing with weighted expert accumulation."""

from __future__ import annotations

import torch
import triton
import triton.language as tl
from triton.language.extra import libdevice


@triton.jit
def _moe_router_kernel(
    x_ptr,
    router_ptr,
    top_idx_ptr,
    top_scores_ptr,
    T,
    H,
    E,
    K: tl.constexpr,
    BLOCK_H: tl.constexpr,
    BLOCK_E: tl.constexpr,
):
    token = tl.program_id(0)
    e_offs = tl.arange(0, BLOCK_E)
    e_mask = e_offs < E
    logits = tl.zeros((BLOCK_E,), dtype=tl.float32)
    for h_start in range(0, H, BLOCK_H):
        h_offs = h_start + tl.arange(0, BLOCK_H)
        h_mask = h_offs < H
        x_vals = tl.load(
            x_ptr + token * H + h_offs, mask=h_mask, other=0.0
        ).to(tl.float32)
        router_vals = tl.load(
            router_ptr + h_offs[:, None] * E + e_offs[None, :],
            mask=h_mask[:, None] & e_mask[None, :],
            other=0.0,
        ).to(tl.float32)
        logits += tl.sum(x_vals[:, None] * router_vals, axis=0)
    logits = tl.where(e_mask, logits, -1.0e38)
    row_max = tl.max(logits, axis=0)
    exp_logits = tl.where(e_mask, libdevice.exp(logits - row_max), 0.0)
    total = tl.sum(exp_logits, axis=0)
    probs = tl.where(e_mask, exp_logits / total, 0.0)
    scores = probs
    for j in tl.static_range(K):
        best = tl.max(scores, axis=0)
        idx = tl.min(
            tl.where((scores == best) & e_mask, e_offs, E), axis=0
        )
        tl.store(top_idx_ptr + token * K + j, idx)
        tl.store(top_scores_ptr + token * K + j, best)
        scores = tl.where(e_offs == idx, -1.0, scores)


@triton.jit
def _moe_normalize_kernel(
    top_w_ptr,
    T,
    K: tl.constexpr,
    BLOCK_K: tl.constexpr,
):
    token = tl.program_id(0)
    offs = tl.arange(0, BLOCK_K)
    mask = offs < K
    values = tl.load(top_w_ptr + token * K + offs, mask=mask, other=0.0)
    total = tl.sum(values, axis=0)
    safe_total = tl.where(total > 0.0, total, 1.0)
    tl.store(top_w_ptr + token * K + offs, values / safe_total, mask=mask)


@triton.jit
def _moe_apply_kernel(
    x_ptr,
    weights_ptr,
    top_idx_ptr,
    top_w_ptr,
    out_ptr,
    T,
    H,
    K: tl.constexpr,
    BLOCK_H: tl.constexpr,
    BLOCK_N: tl.constexpr,
):
    token = tl.program_id(0)
    n_block = tl.program_id(1)
    n_offs = n_block * BLOCK_N + tl.arange(0, BLOCK_N)
    n_mask = n_offs < H
    acc = tl.zeros((BLOCK_N,), dtype=tl.float32)
    for j in tl.static_range(K):
        expert = tl.load(top_idx_ptr + token * K + j)
        weight = tl.load(top_w_ptr + token * K + j)
        expert_acc = tl.zeros((BLOCK_N,), dtype=tl.float32)
        for h_start in range(0, H, BLOCK_H):
            h_offs = h_start + tl.arange(0, BLOCK_H)
            h_mask = h_offs < H
            x_vals = tl.load(
                x_ptr + token * H + h_offs, mask=h_mask, other=0.0
            ).to(tl.float32)
            weight_vals = tl.load(
                weights_ptr
                + expert * H * H
                + h_offs[:, None] * H
                + n_offs[None, :],
                mask=h_mask[:, None] & n_mask[None, :],
                other=0.0,
            ).to(tl.float32)
            expert_acc += tl.sum(x_vals[:, None] * weight_vals, axis=0)
        acc += weight * expert_acc
    tl.store(out_ptr + token * H + n_offs, acc, mask=n_mask)


def triton_moe(
    x: torch.Tensor,
    router_weight: torch.Tensor,
    expert_weights: torch.Tensor,
    *,
    k: int = 1,
) -> torch.Tensor:
    assert x.dim() == 2 and router_weight.dim() == 2 and expert_weights.dim() == 3
    tokens, hidden = x.shape
    experts = router_weight.shape[1]
    assert router_weight.shape == (hidden, experts)
    assert expert_weights.shape == (experts, hidden, hidden)
    assert k >= 1 and k <= experts
    x = x.contiguous()
    router_weight = router_weight.contiguous()
    expert_weights = expert_weights.contiguous()
    out = torch.empty((tokens, hidden), device=x.device, dtype=x.dtype)
    if tokens == 0 or hidden == 0:
        return out
    top_idx = torch.empty((tokens, k), device=x.device, dtype=torch.int32)
    top_w = torch.empty((tokens, k), device=x.device, dtype=torch.float32)
    block_h = 64
    block_e = triton.next_power_of_2(experts)
    _moe_router_kernel[(tokens,)](
        x,
        router_weight,
        top_idx,
        top_w,
        tokens,
        hidden,
        experts,
        K=k,
        BLOCK_H=block_h,
        BLOCK_E=block_e,
        num_warps=4,
    )
    block_k = triton.next_power_of_2(k)
    _moe_normalize_kernel[(tokens,)](
        top_w,
        tokens,
        K=k,
        BLOCK_K=block_k,
    )
    block_n = 128
    grid = (tokens, triton.cdiv(hidden, block_n))
    _moe_apply_kernel[grid](
        x,
        expert_weights,
        top_idx,
        top_w,
        out,
        tokens,
        hidden,
        K=k,
        BLOCK_H=block_h,
        BLOCK_N=block_n,
        num_warps=4,
    )
    return out
