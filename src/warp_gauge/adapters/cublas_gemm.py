"""Local cuBLAS baseline adapter backed by torch.mm.

The reference implementation disables TF32 for fp32 comparisons; the baseline
does the same so its gate tolerance has the same fp32 arithmetic meaning.
"""

from __future__ import annotations

import torch


def cublas_gemm(a, b):
    previous = torch.backends.cuda.matmul.allow_tf32
    torch.backends.cuda.matmul.allow_tf32 = False
    try:
        return torch.mm(a, b)
    finally:
        torch.backends.cuda.matmul.allow_tf32 = previous
