"""Local Triton RMSNorm adapter."""

from __future__ import annotations

import torch
import triton
import triton.language as tl

_EPS = 1e-5


@triton.jit
def _rmsnorm_kernel(
    x_ptr,
    w_ptr,
    out_ptr,
    d,
    eps,
    BLOCK_SIZE: tl.constexpr,
):
    row = tl.program_id(0)
    row_start = row * d
    acc = tl.zeros([BLOCK_SIZE], dtype=tl.float32)
    for block in range(0, tl.cdiv(d, BLOCK_SIZE)):
        offs = block * BLOCK_SIZE + tl.arange(0, BLOCK_SIZE)
        mask = offs < d
        x = tl.load(x_ptr + row_start + offs, mask=mask, other=0.0).to(tl.float32)
        acc += x * x
    mean_sq = tl.sum(acc, axis=0) / d
    rstd = tl.rsqrt(mean_sq + eps)
    for block in range(0, tl.cdiv(d, BLOCK_SIZE)):
        offs = block * BLOCK_SIZE + tl.arange(0, BLOCK_SIZE)
        mask = offs < d
        x = tl.load(x_ptr + row_start + offs, mask=mask, other=0.0).to(tl.float32)
        w = tl.load(w_ptr + offs, mask=mask, other=0.0).to(tl.float32)
        y = x * rstd * w
        tl.store(out_ptr + row_start + offs, y, mask=mask)


def triton_rmsnorm(x: torch.Tensor, weight: torch.Tensor) -> torch.Tensor:
    assert x.shape[-1] == weight.shape[0]
    x = x.contiguous()
    weight = weight.contiguous()
    out = torch.empty_like(x)
    d = x.shape[-1]
    rows = x.numel() // d
    if rows == 0:
        return out
    block_size = 1024
    _rmsnorm_kernel[(rows,)](
        x, weight, out, d, _EPS, BLOCK_SIZE=block_size
    )
    return out
