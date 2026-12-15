"""Local Triton split-half RoPE adapter."""

from __future__ import annotations

import math

import torch
import triton
import triton.language as tl

_BASE = 10000.0


@triton.jit
def _rope_kernel(
    x_ptr,
    out_ptr,
    d,
    length,
    inv_scale,
    HALF_BLOCK: tl.constexpr,
):
    row = tl.program_id(0)
    half = d // 2
    offs = tl.arange(0, HALF_BLOCK)
    mask = offs < half
    position = (row % length).to(tl.float32)
    idx = offs.to(tl.float32)
    inv_freq = tl.exp(inv_scale * idx)
    angles = position * inv_freq
    cos = tl.cos(angles)
    sin = tl.sin(angles)
    base = row * d
    x1 = tl.load(x_ptr + base + offs, mask=mask, other=0.0).to(tl.float32)
    x2 = tl.load(x_ptr + base + half + offs, mask=mask, other=0.0).to(tl.float32)
    out1 = x1 * cos - x2 * sin
    out2 = x2 * cos + x1 * sin
    tl.store(out_ptr + base + offs, out1, mask=mask)
    tl.store(out_ptr + base + half + offs, out2, mask=mask)


def triton_rope(x: torch.Tensor, base: float = _BASE) -> torch.Tensor:
    assert x.dim() >= 2 and x.shape[-1] % 2 == 0
    x = x.contiguous()
    out = torch.empty_like(x)
    d = x.shape[-1]
    length = x.shape[-2]
    rows = x.numel() // d
    if rows == 0:
        return out
    half = d // 2
    half_block = triton.next_power_of_2(half)
    inv_scale = -2.0 * math.log(base) / d
    _rope_kernel[(rows,)](
        x, out, d, length, inv_scale, HALF_BLOCK=half_block
    )
    return out
