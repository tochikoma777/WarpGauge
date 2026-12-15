"""Local Triton split-half RoPE adapter."""

from __future__ import annotations

import torch
import triton
import triton.language as tl
from triton.language.extra import libdevice

_BASE = 10000.0
_FREQ_CACHE: dict[tuple[torch.device, int, float], torch.Tensor] = {}


@triton.jit
def _rope_kernel(
    x_ptr,
    freq_ptr,
    out_ptr,
    d,
    length,
    HALF_BLOCK: tl.constexpr,
):
    row = tl.program_id(0)
    half = d // 2
    offs = tl.arange(0, HALF_BLOCK)
    mask = offs < half
    position = (row % length).to(tl.float32)
    freq = tl.load(freq_ptr + offs, mask=mask, other=0.0)
    angles = position * freq
    cos = libdevice.cos(angles)
    sin = libdevice.sin(angles)
    base = row * d
    x1 = tl.load(x_ptr + base + offs, mask=mask, other=0.0).to(tl.float32)
    x2 = tl.load(x_ptr + base + half + offs, mask=mask, other=0.0).to(tl.float32)
    out1 = x1 * cos - x2 * sin
    out2 = x2 * cos + x1 * sin
    tl.store(out_ptr + base + offs, out1, mask=mask)
    tl.store(out_ptr + base + half + offs, out2, mask=mask)


def _frequencies(x: torch.Tensor, d: int, base: float) -> torch.Tensor:
    key = (x.device, d, float(base))
    cached = _FREQ_CACHE.get(key)
    if cached is None:
        indices = torch.arange(0, d, 2, device=x.device, dtype=torch.float32)
        cached = 1.0 / (base ** (indices / d))
        _FREQ_CACHE[key] = cached
    return cached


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
    frequencies = _frequencies(x, d, base)
    _rope_kernel[(rows,)](
        x, frequencies, out, d, length, HALF_BLOCK=half_block
    )
    return out
