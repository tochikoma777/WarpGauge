"""Local Triton sampling adapter: deterministic temperature/top-k/top-p filter."""

from __future__ import annotations

import torch
import triton
import triton.language as tl
from triton.language.extra import libdevice


@triton.jit
def _sampling_kernel(
    logits_ptr,
    out_ptr,
    vocab,
    temperature,
    top_k,
    top_p,
    BLOCK_V: tl.constexpr,
):
    row = tl.program_id(0)
    offs = tl.arange(0, BLOCK_V)
    mask = offs < vocab
    ptrs = logits_ptr + row * vocab + offs
    x = tl.load(ptrs, mask=mask, other=-1.0e38).to(tl.float32) / temperature
    row_max = tl.max(x, axis=0)
    exp_x = tl.where(mask, libdevice.exp(x - row_max), 0.0)
    total_exp = tl.sum(exp_x, axis=0)
    probs = exp_x / total_exp

    sorted_probs = tl.sort(probs, dim=0, descending=True)
    k_index = tl.maximum(top_k - 1, 0)
    kth = tl.sum(tl.where(offs == k_index, sorted_probs, 0.0), axis=0)
    use_k = (top_k > 0) & (top_k < vocab)
    keep_k = (~use_k) | (probs >= kth)

    cdf = tl.cumsum(sorted_probs, axis=0)
    reached = (cdf >= top_p) & mask
    p_index = tl.min(tl.where(reached, offs, vocab), axis=0)
    pth = tl.sum(tl.where(offs == p_index, sorted_probs, 0.0), axis=0)
    use_p = top_p < 1.0
    keep_p = (~use_p) | (probs >= pth)

    keep = mask & keep_k & keep_p
    filtered = tl.where(keep, probs, 0.0)
    total = tl.sum(filtered, axis=0)
    out = filtered / total
    tl.store(out_ptr + row * vocab + offs, out, mask=mask)


def triton_sampling(
    logits: torch.Tensor,
    *,
    temperature: float = 1.0,
    top_k: int = 0,
    top_p: float = 1.0,
) -> torch.Tensor:
    assert logits.dim() >= 2
    logits = logits.contiguous()
    out = torch.empty_like(logits)
    vocab = logits.shape[-1]
    rows = logits.numel() // vocab
    if rows == 0:
        return out
    block_v = triton.next_power_of_2(vocab)
    _sampling_kernel[(rows,)](
        logits,
        out,
        vocab,
        float(temperature),
        int(top_k),
        float(top_p),
        BLOCK_V=block_v,
        num_warps=4,
    )
    return out
