"""Local stage-1 adapters and their implementation manifests."""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any, Callable

from .cublas_gemm import cublas_gemm
from .triton_attention import triton_attention
from .triton_gemm import triton_gemm
from .triton_rmsnorm import triton_rmsnorm
from .triton_rope import triton_rope
from .triton_silu import triton_silu
from .triton_fused_gemm import triton_fused_gemm
from .triton_kv_cache import triton_kv_cache
from .triton_moe import triton_moe
from .triton_quant_gemm import triton_quant_gemm
from .triton_sampling import triton_sampling
from .triton_sampling_v2 import triton_sampling_v2
from ..correctness import reference_attention

TRITON_ADAPTER_VERSION = "triton_attention_fwd@1"
SDPA_ADAPTER_VERSION = "sdpa_math_wrapper@1"
TRITON_GEMM_ADAPTER_VERSION = "triton_gemm@1"
CUBLAS_GEMM_ADAPTER_VERSION = "cublas_torch_mm@1"
TRITON_SILU_ADAPTER_VERSION = "triton_silu@1"
TRITON_RMSNORM_ADAPTER_VERSION = "triton_rmsnorm@1"
TRITON_ROPE_ADAPTER_VERSION = "triton_rope@1"
TRITON_FUSED_GEMM_ADAPTER_VERSION = "triton_fused_gemm@1"
TRITON_SAMPLING_ADAPTER_VERSION = "triton_sampling@1"
TRITON_SAMPLING_V2_ADAPTER_VERSION = "triton_sampling_v2@1"
TRITON_KV_CACHE_ADAPTER_VERSION = "triton_kv_cache@1"
TRITON_QUANT_GEMM_ADAPTER_VERSION = "triton_quant_gemm@1"
TRITON_MOE_ADAPTER_VERSION = "triton_moe@1"


def _repo_commit() -> str | None:
    try:
        result = subprocess.run(
            ["git", "rev-parse", "HEAD"],
            cwd=Path(__file__).resolve().parents[3],
            capture_output=True,
            text=True,
            check=True,
        )
    except Exception:
        return None
    commit = result.stdout.strip()
    return commit if len(commit) == 40 else None


def _license() -> dict[str, str]:
    return {
        "spdx_id": "Apache-2.0",
        "text_ref": "LICENSE",
        "redistribution": "allowed",
        "result_publication": "allowed",
    }


def manifest(
    *,
    name: str,
    language: str,
    adapter_version: str,
    component: str = "attention",
    shape_constraints: dict[str, Any] | None = None,
    alignment_constraints: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "schema_version": "implementation_manifest@1",
        "name": name,
        "component": component,
        "language": language,
        "visibility": "private",
        "license": _license(),
        "dtype_support": ["fp32", "fp16", "bf16"],
        "shape_constraints": shape_constraints
        or {"D": [64], "causal": [True, False]},
        "alignment_constraints": alignment_constraints
        if alignment_constraints is not None
        else {"head_dim_multiple": 64},
        "build_mode": "source",
        "build_dependencies": [
            {"name": "torch", "version": "2.11.0+cu128", "source": "https://pytorch.org"},
            {"name": "triton", "version": "3.6.0", "source": "https://triton-lang.org"},
        ],
        "source_url": None,
        "source_commit": _repo_commit(),
        "build_artifact_id": None,
        "adapter_version": adapter_version,
        "extensions": {"local": True},
    }


def sdpa_manifest() -> dict[str, Any]:
    return manifest(
        name="torch-sdpa-math",
        language="python",
        adapter_version=SDPA_ADAPTER_VERSION,
    )


def triton_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-flash-attention",
        language="triton",
        adapter_version=TRITON_ADAPTER_VERSION,
    )


def triton_gemm_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-gemm",
        language="triton",
        adapter_version=TRITON_GEMM_ADAPTER_VERSION,
        component="gemm",
        shape_constraints={"M": [1, 17, 512, 2048, 4096], "N": [1, 19, 512, 2048, 4096], "K": [1, 23, 512, 2048, 4096]},
        alignment_constraints={},
    )


def cublas_gemm_manifest() -> dict[str, Any]:
    return manifest(
        name="cublas-torch-mm",
        language="python",
        adapter_version=CUBLAS_GEMM_ADAPTER_VERSION,
        component="gemm",
        shape_constraints={"M": [1, 17, 512, 2048, 4096], "N": [1, 19, 512, 2048, 4096], "K": [1, 23, 512, 2048, 4096]},
        alignment_constraints={},
    )


def triton_silu_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-silu",
        language="triton",
        adapter_version=TRITON_SILU_ADAPTER_VERSION,
        component="activation",
        shape_constraints={
            "shape_id": [
                "act_1d_odd",
                "act_2d_odd",
                "act_3d_odd",
                "act_4d_base",
                "act_4d_large",
            ]
        },
        alignment_constraints={},
    )


def triton_rmsnorm_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-rmsnorm",
        language="triton",
        adapter_version=TRITON_RMSNORM_ADAPTER_VERSION,
        component="norm",
        shape_constraints={
            "shape_id": [
                "norm_min",
                "norm_odd",
                "norm_base",
                "norm_llama",
                "norm_large",
            ]
        },
        alignment_constraints={},
    )


def triton_rope_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-rope",
        language="triton",
        adapter_version=TRITON_ROPE_ADAPTER_VERSION,
        component="rope",
        shape_constraints={
            "shape_id": [
                "rope_min",
                "rope_odd",
                "rope_base",
                "rope_llama",
                "rope_large",
            ]
        },
        alignment_constraints={},
    )


def triton_fused_gemm_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-fused-gemm",
        language="triton",
        adapter_version=TRITON_FUSED_GEMM_ADAPTER_VERSION,
        component="fused_gemm",
        shape_constraints={
            "shape_id": [
                "fused_min",
                "fused_odd",
                "fused_base",
                "fused_wide",
                "fused_large",
            ]
        },
        alignment_constraints={},
    )


def triton_sampling_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-sampling",
        language="triton",
        adapter_version=TRITON_SAMPLING_ADAPTER_VERSION,
        component="sampling",
        shape_constraints={
            "shape_id": [
                "sample_greedy",
                "sample_topk",
                "sample_topp",
                "sample_mixed",
                "sample_large",
            ]
        },
        alignment_constraints={},
    )


def triton_sampling_v2_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-sampling-v2",
        language="triton",
        adapter_version=TRITON_SAMPLING_V2_ADAPTER_VERSION,
        component="sampling_v2",
        shape_constraints={
            "shape_id": [
                "sample_v2_min",
                "sample_v2_odd",
                "sample_v2_topk",
                "sample_v2_topp",
                "sample_v2_mixed",
            ]
        },
        alignment_constraints={},
    )


def triton_kv_cache_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-kv-cache",
        language="triton",
        adapter_version=TRITON_KV_CACHE_ADAPTER_VERSION,
        component="kv_cache",
        shape_constraints={
            "shape_id": [
                "kv_min",
                "kv_odd",
                "kv_decode",
                "kv_base",
                "kv_large",
            ]
        },
        alignment_constraints={},
    )


def triton_quant_gemm_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-quant-gemm",
        language="triton",
        adapter_version=TRITON_QUANT_GEMM_ADAPTER_VERSION,
        component="quantization",
        shape_constraints={
            "shape_id": [
                "quant_min",
                "quant_odd",
                "quant_base",
                "quant_wide",
                "quant_large",
            ]
        },
        alignment_constraints={},
    )


def triton_moe_manifest() -> dict[str, Any]:
    return manifest(
        name="triton-moe",
        language="triton",
        adapter_version=TRITON_MOE_ADAPTER_VERSION,
        component="moe",
        shape_constraints={
            "shape_id": [
                "moe_min",
                "moe_odd",
                "moe_base",
                "moe_wide",
                "moe_large",
            ]
        },
        alignment_constraints={},
    )


def sdpa_invoke(q, k, v, *, causal: bool, scale: float | None = None):
    return reference_attention(q, k, v, causal=causal, scale=scale)


def triton_invoke(q, k, v, *, causal: bool, scale: float | None = None):
    return triton_attention(q, k, v, causal=causal, scale=scale)


def triton_gemm_invoke(a, b):
    return triton_gemm(a, b)


def cublas_gemm_invoke(a, b):
    return cublas_gemm(a, b)


def triton_silu_invoke(x):
    return triton_silu(x)


def triton_rmsnorm_invoke(x, weight):
    return triton_rmsnorm(x, weight)


def triton_rope_invoke(x):
    return triton_rope(x)


def triton_fused_gemm_invoke(a, b, bias):
    return triton_fused_gemm(a, b, bias)


def triton_sampling_invoke(logits, *, temperature=1.0, top_k=0, top_p=1.0):
    return triton_sampling(
        logits, temperature=temperature, top_k=top_k, top_p=top_p
    )


def triton_sampling_v2_invoke(
    logits, uniforms, *, temperature=1.0, top_k=0, top_p=1.0
):
    return triton_sampling_v2(
        logits, uniforms, temperature=temperature, top_k=top_k, top_p=top_p
    )


def triton_kv_cache_invoke(cache_k, cache_v, k_new, v_new, *, offset=0):
    return triton_kv_cache(
        cache_k, cache_v, k_new, v_new, offset=offset
    )


def triton_quant_gemm_invoke(a, b):
    return triton_quant_gemm(a, b)


def triton_moe_invoke(x, router_weight, expert_weights, *, k=1):
    return triton_moe(x, router_weight, expert_weights, k=k)


ADAPTERS: list[dict[str, Any]] = [
    {
        "manifest": sdpa_manifest(),
        "invoke": sdpa_invoke,
        "adapter_version": SDPA_ADAPTER_VERSION,
    },
    {
        "manifest": triton_manifest(),
        "invoke": triton_invoke,
        "adapter_version": TRITON_ADAPTER_VERSION,
    },
    {
        "manifest": triton_gemm_manifest(),
        "invoke": triton_gemm_invoke,
        "adapter_version": TRITON_GEMM_ADAPTER_VERSION,
    },
    {
        "manifest": cublas_gemm_manifest(),
        "invoke": cublas_gemm_invoke,
        "adapter_version": CUBLAS_GEMM_ADAPTER_VERSION,
    },
    {
        "manifest": triton_silu_manifest(),
        "invoke": triton_silu_invoke,
        "adapter_version": TRITON_SILU_ADAPTER_VERSION,
    },
    {
        "manifest": triton_rmsnorm_manifest(),
        "invoke": triton_rmsnorm_invoke,
        "adapter_version": TRITON_RMSNORM_ADAPTER_VERSION,
    },
    {
        "manifest": triton_rope_manifest(),
        "invoke": triton_rope_invoke,
        "adapter_version": TRITON_ROPE_ADAPTER_VERSION,
    },
    {
        "manifest": triton_fused_gemm_manifest(),
        "invoke": triton_fused_gemm_invoke,
        "adapter_version": TRITON_FUSED_GEMM_ADAPTER_VERSION,
    },
    {
        "manifest": triton_sampling_manifest(),
        "invoke": triton_sampling_invoke,
        "adapter_version": TRITON_SAMPLING_ADAPTER_VERSION,
    },
    {
        "manifest": triton_sampling_v2_manifest(),
        "invoke": triton_sampling_v2_invoke,
        "adapter_version": TRITON_SAMPLING_V2_ADAPTER_VERSION,
    },
    {
        "manifest": triton_kv_cache_manifest(),
        "invoke": triton_kv_cache_invoke,
        "adapter_version": TRITON_KV_CACHE_ADAPTER_VERSION,
    },
    {
        "manifest": triton_quant_gemm_manifest(),
        "invoke": triton_quant_gemm_invoke,
        "adapter_version": TRITON_QUANT_GEMM_ADAPTER_VERSION,
    },
    {
        "manifest": triton_moe_manifest(),
        "invoke": triton_moe_invoke,
        "adapter_version": TRITON_MOE_ADAPTER_VERSION,
    },
]


def adapter_invoke(adapter_version: str) -> Callable:
    for adapter in ADAPTERS:
        if adapter["adapter_version"] == adapter_version:
            return adapter["invoke"]
    raise KeyError(f"unknown adapter version: {adapter_version}")
