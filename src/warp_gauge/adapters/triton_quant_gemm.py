"""Local Triton INT8 symmetric per-tensor dynamic W8A8 quantized GEMM adapter."""

from __future__ import annotations

import torch
import triton
import triton.language as tl
from triton.language.extra import libdevice


@triton.jit
def _absmax_kernel(x_ptr, out_ptr, n_elements, BLOCK: tl.constexpr):
    pid = tl.program_id(0)
    offsets = pid * BLOCK + tl.arange(0, BLOCK)
    mask = offsets < n_elements
    values = tl.load(x_ptr + offsets, mask=mask, other=0.0).to(tl.float32)
    maximum = tl.max(tl.abs(values), axis=0)
    tl.store(out_ptr + pid, maximum)


@triton.jit
def _reduce_max_kernel(partial_ptr, out_ptr, count, BLOCK: tl.constexpr):
    offsets = tl.arange(0, BLOCK)
    mask = offsets < count
    values = tl.load(partial_ptr + offsets, mask=mask, other=0.0)
    tl.store(out_ptr, tl.max(values, axis=0))


@triton.jit
def _quantize_kernel(x_ptr, out_ptr, scale_ptr, n_elements, BLOCK: tl.constexpr):
    pid = tl.program_id(0)
    offsets = pid * BLOCK + tl.arange(0, BLOCK)
    mask = offsets < n_elements
    scale = tl.load(scale_ptr)
    values = tl.load(x_ptr + offsets, mask=mask, other=0.0).to(tl.float32)
    safe_scale = tl.where(scale > 0.0, scale, 1.0)
    scaled = libdevice.div_rn(values, safe_scale)
    rounded = libdevice.rint(scaled)
    clamped = tl.minimum(tl.maximum(rounded, -127.0), 127.0)
    quantized = tl.where(scale > 0.0, clamped, 0.0)
    tl.store(out_ptr + offsets, quantized.to(tl.int8), mask=mask)


@triton.jit
def _quant_gemm_kernel(
    a_ptr,
    b_ptr,
    c_ptr,
    scale_a_ptr,
    scale_b_ptr,
    M,
    N,
    K,
    BLOCK_M: tl.constexpr,
    BLOCK_N: tl.constexpr,
    BLOCK_K: tl.constexpr,
):
    pid_m = tl.program_id(0)
    pid_n = tl.program_id(1)
    rows = pid_m * BLOCK_M + tl.arange(0, BLOCK_M)
    cols = pid_n * BLOCK_N + tl.arange(0, BLOCK_N)
    k_offsets = tl.arange(0, BLOCK_K)
    acc = tl.zeros((BLOCK_M, BLOCK_N), dtype=tl.float32)
    for k_start in range(0, K, BLOCK_K):
        k = k_start + k_offsets
        a_mask = (rows[:, None] < M) & (k[None, :] < K)
        b_mask = (k[:, None] < K) & (cols[None, :] < N)
        a = tl.load(
            a_ptr + rows[:, None] * K + k[None, :], mask=a_mask, other=0
        ).to(tl.float32)
        b = tl.load(
            b_ptr + k[:, None] * N + cols[None, :], mask=b_mask, other=0
        ).to(tl.float32)
        acc = tl.dot(a, b, acc, input_precision="ieee")
    scale = tl.load(scale_a_ptr) * tl.load(scale_b_ptr)
    acc = acc * scale
    c_mask = (rows[:, None] < M) & (cols[None, :] < N)
    tl.store(c_ptr + rows[:, None] * N + cols[None, :], acc, mask=c_mask)


def _tensor_scale(values: torch.Tensor) -> torch.Tensor:
    flat = values.contiguous()
    count = flat.numel()
    block = 1024
    grid = (triton.cdiv(count, block),)
    partial = torch.empty(grid[0], device=flat.device, dtype=torch.float32)
    _absmax_kernel[grid](flat, partial, count, BLOCK=block)
    reduce_block = triton.next_power_of_2(grid[0])
    maximum = torch.empty(1, device=flat.device, dtype=torch.float32)
    _reduce_max_kernel[(1,)](partial, maximum, grid[0], BLOCK=reduce_block)
    return maximum / 127.0


def _quantize_tensor(values: torch.Tensor, scale: torch.Tensor) -> torch.Tensor:
    flat = values.contiguous()
    out = torch.empty(flat.shape, device=flat.device, dtype=torch.int8)
    count = flat.numel()
    block = 1024
    grid = (triton.cdiv(count, block),)
    _quantize_kernel[grid](flat, out, scale, count, BLOCK=block)
    return out


def triton_quant_gemm(a: torch.Tensor, b: torch.Tensor) -> torch.Tensor:
    assert a.dim() == 2 and b.dim() == 2
    assert a.shape[1] == b.shape[0]
    a = a.contiguous()
    b = b.contiguous()
    m, k = a.shape
    n = b.shape[1]
    out = torch.empty((m, n), device=a.device, dtype=a.dtype)
    if m == 0 or n == 0 or k == 0:
        return out
    scale_a = _tensor_scale(a)
    scale_b = _tensor_scale(b)
    q_a = _quantize_tensor(a, scale_a)
    q_b = _quantize_tensor(b, scale_b)
    block_m, block_n, block_k = 32, 32, 32
    grid = (triton.cdiv(m, block_m), triton.cdiv(n, block_n))
    _quant_gemm_kernel[grid](
        q_a,
        q_b,
        out,
        scale_a,
        scale_b,
        m,
        n,
        k,
        BLOCK_M=block_m,
        BLOCK_N=block_n,
        BLOCK_K=block_k,
        num_warps=4,
    )
    return out
