"""Triton flash-attention forward kernel used as the stage-1 candidate."""

from __future__ import annotations

import math

import torch
import triton
import triton.language as tl


@triton.jit
def _attention_fwd(
    Q,
    K,
    V,
    O,
    stride_qz: tl.constexpr,
    stride_qh: tl.constexpr,
    stride_qm: tl.constexpr,
    stride_qk: tl.constexpr,
    stride_kz: tl.constexpr,
    stride_kh: tl.constexpr,
    stride_kn: tl.constexpr,
    stride_kk: tl.constexpr,
    stride_vz: tl.constexpr,
    stride_vh: tl.constexpr,
    stride_vn: tl.constexpr,
    stride_vk: tl.constexpr,
    stride_oz: tl.constexpr,
    stride_oh: tl.constexpr,
    stride_om: tl.constexpr,
    stride_on: tl.constexpr,
    HQ: tl.constexpr,
    HKV: tl.constexpr,
    N_Q: tl.constexpr,
    N_KV: tl.constexpr,
    scale,
    HEAD_DIM: tl.constexpr,
    BLOCK_M: tl.constexpr,
    BLOCK_N: tl.constexpr,
    CAUSAL: tl.constexpr,
    PRECISION: tl.constexpr,
):
    pid_m = tl.program_id(0)
    pid_h = tl.program_id(1)
    pid_z = tl.program_id(2)

    kv_head = pid_h // (HQ // HKV)
    offs_m = pid_m * BLOCK_M + tl.arange(0, BLOCK_M)
    offs_n = tl.arange(0, BLOCK_N)
    offs_d = tl.arange(0, HEAD_DIM)

    q_ptrs = (
        Q
        + pid_z * stride_qz
        + pid_h * stride_qh
        + offs_m[:, None] * stride_qm
        + offs_d[None, :] * stride_qk
    )
    q = tl.load(q_ptrs, mask=offs_m[:, None] < N_Q, other=0.0)

    acc = tl.zeros((BLOCK_M, HEAD_DIM), dtype=tl.float32)
    m_i = tl.full((BLOCK_M,), -float("inf"), dtype=tl.float32)
    l_i = tl.zeros((BLOCK_M,), dtype=tl.float32)

    hi = (pid_m + 1) * BLOCK_M if CAUSAL else N_KV
    for start_n in range(0, hi, BLOCK_N):
        start_n = tl.multiple_of(start_n, BLOCK_N)
        n_idx = start_n + offs_n

        k_ptrs = (
            K
            + pid_z * stride_kz
            + kv_head * stride_kh
            + n_idx[:, None] * stride_kn
            + offs_d[None, :] * stride_kk
        )
        k = tl.load(k_ptrs, mask=n_idx[:, None] < N_KV, other=0.0)

        qk = tl.dot(q, tl.trans(k), input_precision=PRECISION) * scale
        qk = tl.where(n_idx[None, :] < N_KV, qk, -float("inf"))
        if CAUSAL:
            qk = tl.where(offs_m[:, None] >= n_idx[None, :], qk, -float("inf"))

        m_ij = tl.maximum(m_i, tl.max(qk, 1))
        qk = qk - m_ij[:, None]
        p = tl.math.exp2(qk * 1.4426950408889634)
        alpha = tl.math.exp2((m_i - m_ij) * 1.4426950408889634)

        v_ptrs = (
            V
            + pid_z * stride_vz
            + kv_head * stride_vh
            + n_idx[:, None] * stride_vn
            + offs_d[None, :] * stride_vk
        )
        v = tl.load(v_ptrs, mask=n_idx[:, None] < N_KV, other=0.0)

        l_i = l_i * alpha + tl.sum(p, 1)
        # Stage 1 is correctness-first: keep the probability × value product in
        # fp32 so fp16/bf16 candidates do not lose accuracy at large magnitudes.
        acc = acc * alpha[:, None] + tl.dot(
            p, v.to(tl.float32), input_precision="ieee"
        )
        m_i = m_ij

    acc = acc / l_i[:, None]
    o_ptrs = (
        O
        + pid_z * stride_oz
        + pid_h * stride_oh
        + offs_m[:, None] * stride_om
        + offs_d[None, :] * stride_on
    )
    tl.store(o_ptrs, acc.to(q.dtype), mask=offs_m[:, None] < N_Q)


def triton_attention(q, k, v, *, causal: bool, scale: float | None = None):
    """Run the Triton kernel for Q/K/V with optional GQA and causal masking."""
    if q.shape[-1] != 64:
        raise ValueError("stage-1 Triton kernel supports head_dim=64 only")
    if q.dim() != 4 or k.dim() != 4 or v.dim() != 4:
        raise ValueError("expected [B, H, L, D] tensors")
    batch, heads, q_len, head_dim = q.shape
    kv_heads = k.shape[1]
    kv_len = k.shape[2]
    if causal and q_len != kv_len:
        raise ValueError("causal stage-1 kernel requires Lq == Lkv")
    q, k, v = q.contiguous(), k.contiguous(), v.contiguous()
    out = torch.empty_like(q)
    scale = (1.0 / math.sqrt(head_dim)) if scale is None else scale
    precision = "ieee" if q.dtype == torch.float32 else "tf32"
    grid = (triton.cdiv(q_len, 64), heads, batch)
    _attention_fwd[grid](
        q,
        k,
        v,
        out,
        q.stride(0),
        q.stride(1),
        q.stride(2),
        q.stride(3),
        k.stride(0),
        k.stride(1),
        k.stride(2),
        k.stride(3),
        v.stride(0),
        v.stride(1),
        v.stride(2),
        v.stride(3),
        out.stride(0),
        out.stride(1),
        out.stride(2),
        out.stride(3),
        heads,
        kv_heads,
        q_len,
        kv_len,
        scale,
        HEAD_DIM=head_dim,
        BLOCK_M=64,
        BLOCK_N=64,
        CAUSAL=causal,
        PRECISION=precision,
        num_warps=4,
        num_stages=2,
    )
    return out
