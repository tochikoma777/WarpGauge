"""Component registry: shapes, references, tolerances and call conventions."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Callable

from . import activation, fused_gemm, gemm, kv_cache, moe, norm, quantization, rope, sampling, sampling_v2
from .canonical import content_id
from .correctness import (
    DTYPE_TOLERANCES as ATTENTION_TOLERANCES,
    REFERENCE_ID as ATTENTION_REFERENCE_ID,
    SHAPES as ATTENTION_SHAPES,
    generate_attention_inputs,
    reference_attention,
)
from .distributions import DISTRIBUTIONS


@dataclass(frozen=True)
class ComponentSpec:
    name: str
    shapes: list[dict[str, Any]]
    reference_id: str
    tolerances: dict[str, dict[str, float]]
    generate: Callable[..., tuple[Any, ...]]
    reference: Callable[..., Any]
    call_kwargs: Callable[[dict[str, Any]], dict[str, Any]]
    input_names: tuple[str, ...]
    protocol_version: str
    tolerance_scope: str = "elementwise"


def _attention_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {"causal": shape["causal"], "scale": 1.0 / math.sqrt(shape["D"])}


def _gemm_kwargs(shape: dict[str, Any]) -> dict[str, Any]:
    return {}


COMPONENTS: dict[str, ComponentSpec] = {
    "attention": ComponentSpec(
        name="attention",
        shapes=ATTENTION_SHAPES,
        reference_id=ATTENTION_REFERENCE_ID,
        tolerances=ATTENTION_TOLERANCES,
        generate=generate_attention_inputs,
        reference=reference_attention,
        call_kwargs=_attention_kwargs,
        input_names=("q", "k", "v"),
        protocol_version="attention_warm_v1",
    ),
    "gemm": ComponentSpec(
        name="gemm",
        shapes=gemm.SHAPES,
        reference_id=gemm.REFERENCE_ID,
        tolerances=gemm.DTYPE_TOLERANCES,
        generate=gemm.generate_gemm_inputs,
        reference=gemm.reference_gemm,
        call_kwargs=_gemm_kwargs,
        input_names=("a", "b"),
        protocol_version="gemm_warm_v1",
        tolerance_scope="matrix",
    ),
    "activation": ComponentSpec(
        name="activation",
        shapes=activation.SHAPES,
        reference_id=activation.REFERENCE_ID,
        tolerances=activation.DTYPE_TOLERANCES,
        generate=activation.generate_activation_inputs,
        reference=activation.reference_silu,
        call_kwargs=activation.activation_call_kwargs,
        input_names=("x",),
        protocol_version="activation_warm_v1",
    ),
    "norm": ComponentSpec(
        name="norm",
        shapes=norm.SHAPES,
        reference_id=norm.REFERENCE_ID,
        tolerances=norm.DTYPE_TOLERANCES,
        generate=norm.generate_norm_inputs,
        reference=norm.reference_rmsnorm,
        call_kwargs=norm.norm_call_kwargs,
        input_names=("x", "weight"),
        protocol_version="norm_warm_v1",
    ),
    "rope": ComponentSpec(
        name="rope",
        shapes=rope.SHAPES,
        reference_id=rope.REFERENCE_ID,
        tolerances=rope.DTYPE_TOLERANCES,
        generate=rope.generate_rope_inputs,
        reference=rope.reference_rope,
        call_kwargs=rope.rope_call_kwargs,
        input_names=("x",),
        protocol_version="rope_warm_v1",
    ),
    "fused_gemm": ComponentSpec(
        name="fused_gemm",
        shapes=fused_gemm.SHAPES,
        reference_id=fused_gemm.REFERENCE_ID,
        tolerances=fused_gemm.DTYPE_TOLERANCES,
        generate=fused_gemm.generate_fused_gemm_inputs,
        reference=fused_gemm.reference_fused_gemm,
        call_kwargs=fused_gemm.fused_gemm_call_kwargs,
        input_names=("a", "b", "bias"),
        protocol_version="fused_gemm_warm_v1",
        tolerance_scope="matrix",
    ),
    "sampling": ComponentSpec(
        name="sampling",
        shapes=sampling.SHAPES,
        reference_id=sampling.REFERENCE_ID,
        tolerances=sampling.DTYPE_TOLERANCES,
        generate=sampling.generate_sampling_inputs,
        reference=sampling.reference_sampling,
        call_kwargs=sampling.sampling_call_kwargs,
        input_names=("logits",),
        protocol_version="sampling_warm_v1",
    ),
    "sampling_v2": ComponentSpec(
        name="sampling_v2",
        shapes=sampling_v2.SHAPES,
        reference_id=sampling_v2.REFERENCE_ID,
        tolerances=sampling_v2.DTYPE_TOLERANCES,
        generate=sampling_v2.generate_sampling_v2_inputs,
        reference=sampling_v2.reference_sampling_v2,
        call_kwargs=sampling_v2.sampling_v2_call_kwargs,
        input_names=("logits", "uniforms"),
        protocol_version="sampling_v2_warm_v1",
    ),
    "kv_cache": ComponentSpec(
        name="kv_cache",
        shapes=kv_cache.SHAPES,
        reference_id=kv_cache.REFERENCE_ID,
        tolerances=kv_cache.DTYPE_TOLERANCES,
        generate=kv_cache.generate_kv_cache_inputs,
        reference=kv_cache.reference_kv_cache_copy,
        call_kwargs=kv_cache.kv_cache_call_kwargs,
        input_names=("cache_k", "cache_v", "k_new", "v_new"),
        protocol_version="kv_cache_warm_v1",
    ),
    "quantization": ComponentSpec(
        name="quantization",
        shapes=quantization.SHAPES,
        reference_id=quantization.REFERENCE_ID,
        tolerances=quantization.DTYPE_TOLERANCES,
        generate=quantization.generate_quantization_inputs,
        reference=quantization.reference_quant_gemm,
        call_kwargs=quantization.quantization_call_kwargs,
        input_names=("a", "b"),
        protocol_version="quant_gemm_warm_v1",
        tolerance_scope="matrix",
    ),
    "moe": ComponentSpec(
        name="moe",
        shapes=moe.SHAPES,
        reference_id=moe.REFERENCE_ID,
        tolerances=moe.DTYPE_TOLERANCES,
        generate=moe.generate_moe_inputs,
        reference=moe.reference_moe,
        call_kwargs=moe.moe_call_kwargs,
        input_names=("x", "router_weight", "expert_weights"),
        protocol_version="moe_warm_v1",
        tolerance_scope="matrix",
    ),
}


def get_component(name: str) -> ComponentSpec:
    try:
        return COMPONENTS[name]
    except KeyError:
        raise SystemExit(
            f"unknown component: {name} (expected one of {sorted(COMPONENTS)})"
        ) from None


def shape_for(component: str, shape_id: str) -> dict[str, Any]:
    spec = get_component(component)
    for shape in spec.shapes:
        if shape["shape_id"] == shape_id:
            return shape
    raise SystemExit(
        f"unknown shape_id for {component}: {shape_id} "
        f"(expected one of {[shape['shape_id'] for shape in spec.shapes]})"
    )


def shape_matrix_id(component: str, seed: int = 0) -> str:
    spec = get_component(component)
    return content_id(
        {
            "component": spec.name,
            "shapes": spec.shapes,
            "dtypes": sorted(spec.tolerances),
            "distributions": DISTRIBUTIONS,
            "seed": seed,
            "reference_id": spec.reference_id,
        }
    )
