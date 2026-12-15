"""Local Triton KV cache adapter: out-of-place contiguous cache append."""

from __future__ import annotations

import torch
import triton
import triton.language as tl


@triton.jit
def _kv_cache_kernel(
    cache_k_ptr,
    cache_v_ptr,
    k_new_ptr,
    v_new_ptr,
    out_k_ptr,
    out_v_ptr,
    capacity,
    new_len,
    offset,
    d,
    BLOCK_D: tl.constexpr,
):
    row = tl.program_id(0)
    slot = row // capacity
    pos = row % capacity
    in_new = (pos >= offset) & (pos < offset + new_len)
    new_row = tl.where(in_new, slot * new_len + (pos - offset), 0)
    offs = tl.arange(0, BLOCK_D)
    mask = offs < d
    new_mask = mask & in_new
    row_base = row * d
    new_base = new_row * d
    k_old = tl.load(cache_k_ptr + row_base + offs, mask=mask, other=0.0)
    v_old = tl.load(cache_v_ptr + row_base + offs, mask=mask, other=0.0)
    k_val = tl.load(k_new_ptr + new_base + offs, mask=new_mask, other=0.0)
    v_val = tl.load(v_new_ptr + new_base + offs, mask=new_mask, other=0.0)
    k_out = tl.where(in_new, k_val, k_old)
    v_out = tl.where(in_new, v_val, v_old)
    tl.store(out_k_ptr + row_base + offs, k_out, mask=mask)
    tl.store(out_v_ptr + row_base + offs, v_out, mask=mask)


def triton_kv_cache(
    cache_k: torch.Tensor,
    cache_v: torch.Tensor,
    k_new: torch.Tensor,
    v_new: torch.Tensor,
    *,
    offset: int = 0,
) -> tuple[torch.Tensor, torch.Tensor]:
    assert cache_k.dim() == 4 and cache_v.dim() == 4
    assert k_new.dim() == 4 and v_new.dim() == 4
    cache_k = cache_k.contiguous()
    cache_v = cache_v.contiguous()
    k_new = k_new.contiguous()
    v_new = v_new.contiguous()
    out_k = torch.empty_like(cache_k)
    out_v = torch.empty_like(cache_v)
    rows = cache_k.numel() // cache_k.shape[-1]
    if rows == 0:
        return out_k, out_v
    d = cache_k.shape[-1]
    capacity = cache_k.shape[2]
    new_len = k_new.shape[2]
    block_d = triton.next_power_of_2(d)
    _kv_cache_kernel[(rows,)](
        cache_k,
        cache_v,
        k_new,
        v_new,
        out_k,
        out_v,
        capacity,
        new_len,
        int(offset),
        d,
        BLOCK_D=block_d,
        num_warps=1,
    )
    return out_k, out_v
