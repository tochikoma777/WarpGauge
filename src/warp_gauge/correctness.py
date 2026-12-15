"""Attention correctness gate @1.

The gate compares a candidate invocation against a versioned PyTorch SDPA math
reference. Timing is never allowed to consume a candidate that has not passed.
"""

from __future__ import annotations

import hashlib
import math
from typing import Any, Callable

from .canonical import content_id
from .distributions import DISTRIBUTIONS, generate_values, require_torch

try:  # keep the module importable for contract-only tests / CI without torch
    import torch
    import torch.nn.functional as F
except Exception:  # pragma: no cover - exercised only when torch is absent
    torch = None
    F = None

REFERENCE_ID = "reference_attention_sdpa_math@1"
SCHEMA_VERSION = "correctness_report@1"
DTYPE_TOLERANCES = {
    # fp32 calibrated on 2026-12-11 against a float64 ground truth: the SDPA
    # math reference itself differs from fp64 by up to 1.29e-4, so the
    # provisional 1e-6/1e-5 pair was below reference noise. fp16/bf16 values
    # remain the provisional gate and passed without adjustment.
    "fp32": {"rtol": 1e-4, "atol": 1e-4},
    "fp16": {"rtol": 1e-3, "atol": 1e-3},
    "bf16": {"rtol": 1e-2, "atol": 1e-2},
}
SHAPES = [
    {"shape_id": "mha_min", "B": 1, "Hq": 1, "Hkv": 1, "Lq": 1, "Lkv": 1, "D": 64, "causal": False},
    {"shape_id": "mha_odd", "B": 1, "Hq": 4, "Hkv": 4, "Lq": 17, "Lkv": 19, "D": 64, "causal": False},
    {"shape_id": "gqa_basic", "B": 1, "Hq": 8, "Hkv": 2, "Lq": 32, "Lkv": 16, "D": 64, "causal": False},
    {"shape_id": "mha_causal", "B": 1, "Hq": 4, "Hkv": 4, "Lq": 32, "Lkv": 32, "D": 64, "causal": True},
    {"shape_id": "mha_base", "B": 2, "Hq": 8, "Hkv": 8, "Lq": 128, "Lkv": 128, "D": 64, "causal": False},
]


def _inputs(shape: dict[str, Any], distribution: str, seed: int, dtype: str):
    b, hq, hkv, lq, lkv, d = (
        shape["B"],
        shape["Hq"],
        shape["Hkv"],
        shape["Lq"],
        shape["Lkv"],
        shape["D"],
    )
    q = generate_values(distribution, (b, hq, lq, d), seed, dtype)
    k = generate_values(distribution, (b, hkv, lkv, d), seed + 1, dtype)
    v = generate_values(distribution, (b, hkv, lkv, d), seed + 2, dtype)
    return q, k, v


def generate_attention_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
):
    """Public wrapper used by the measurement protocol."""
    return _inputs(shape, distribution, seed, dtype)


def reference_attention(q, k, v, *, causal: bool, scale: float | None = None):
    """PyTorch SDPA math backend in fp32, cast back to the candidate dtype."""
    require_torch()
    heads = q.shape[1]
    kv_heads = k.shape[1]
    if heads != kv_heads:
        if heads % kv_heads:
            raise ValueError("Hq must be a multiple of Hkv")
        repeat = heads // kv_heads
        k = k.repeat_interleave(repeat, dim=1)
        v = v.repeat_interleave(repeat, dim=1)
    with torch.no_grad():
        from torch.nn.attention import SDPBackend, sdpa_kernel

        with sdpa_kernel(SDPBackend.MATH):
            out = F.scaled_dot_product_attention(
                q.float(), k.float(), v.float(), is_causal=causal, scale=scale
            )
    return out.to(q.dtype)


def _as_outputs(value) -> tuple:
    if isinstance(value, (tuple, list)):
        return tuple(value)
    return (value,)


def _finite(value) -> bool:
    return all(bool(torch.isfinite(tensor).all().item()) for tensor in _as_outputs(value))


def _digest(value) -> str:
    outputs = _as_outputs(value)
    if len(outputs) == 1:
        raw = outputs[0].detach().contiguous().cpu().view(torch.uint8).numpy().tobytes()
        return hashlib.sha256(raw).hexdigest()
    hasher = hashlib.sha256()
    for tensor in outputs:
        hasher.update(
            tensor.detach().contiguous().cpu().view(torch.uint8).numpy().tobytes()
        )
    return hasher.hexdigest()


def _max_abs(left, right) -> float:
    left_outputs = _as_outputs(left)
    right_outputs = _as_outputs(right)
    if len(left_outputs) != len(right_outputs):
        return float("inf")
    return max(
        (
            float((l.float() - r.float()).abs().max().item())
            for l, r in zip(left_outputs, right_outputs)
        ),
        default=0.0,
    )


def _passes(
    candidate,
    reference,
    dtype: str,
    tolerance_table: dict[str, dict[str, float]],
    scope: str,
) -> tuple[bool, float, float]:
    tolerance = tolerance_table[dtype]
    candidate_outputs = _as_outputs(candidate)
    reference_outputs = _as_outputs(reference)
    if len(candidate_outputs) != len(reference_outputs):
        return False, float("inf"), float("inf")
    if scope == "matrix":
        scale = max(
            (float(item.float().abs().max().item()) for item in reference_outputs),
            default=0.0,
        )
        allowed = tolerance["atol"] + tolerance["rtol"] * scale
        max_abs = 0.0
        for candidate_item, reference_item in zip(candidate_outputs, reference_outputs):
            diff = (candidate_item.float() - reference_item.float()).abs()
            max_abs = max(max_abs, float(diff.max().item()))
        return max_abs <= allowed, max_abs, max_abs / max(scale, 1e-12)
    passed = True
    max_abs = 0.0
    max_rel = 0.0
    for candidate_item, reference_item in zip(candidate_outputs, reference_outputs):
        diff = (candidate_item.float() - reference_item.float()).abs()
        allowed = tolerance["atol"] + tolerance["rtol"] * reference_item.float().abs()
        passed = passed and bool((diff <= allowed).all().item())
        max_abs = max(max_abs, float(diff.max().item()))
        max_rel = max(
            max_rel,
            float(
                (diff / reference_item.float().abs().clamp_min(1e-12)).max().item()
            ),
        )
    return passed, max_abs, max_rel


def _shortcut(
    candidate: Callable,
    inputs: tuple,
    call_kwargs: dict[str, Any],
    *,
    reference: Callable,
    input_names: tuple[str, ...],
    dtype: str,
) -> dict[str, Any]:
    """Detect implementations that ignore an input or the effective mask."""
    base_ref = reference(*inputs, **call_kwargs)
    base_cand = candidate(*inputs, **call_kwargs)
    flags: dict[str, Any] = {}

    for name, index in zip(input_names, range(len(inputs))):
        perturbed = list(inputs)
        moved = perturbed[index].clone()
        moved.view(-1)[0] += 4.0
        perturbed[index] = moved
        ref_delta = _max_abs(base_ref, reference(*perturbed, **call_kwargs))
        cand_delta = _max_abs(base_cand, candidate(*perturbed, **call_kwargs))
        flags[f"{name}_ignored"] = bool(ref_delta > 1e-6 and cand_delta == 0.0)

    if call_kwargs.get("causal"):
        flipped = {**call_kwargs, "causal": False}
        ref_delta = _max_abs(base_ref, reference(*inputs, **flipped))
        cand_delta = _max_abs(base_cand, candidate(*inputs, **flipped))
        flags["mask_ignored"] = bool(ref_delta > 1e-6 and cand_delta == 0.0)
    else:
        flags["mask_ignored"] = False

    return flags


def shape_supported(shape: dict[str, Any], constraints: Any) -> bool:
    """Check a shape against manifest shape_constraints (list membership / equality)."""
    if not isinstance(constraints, dict):
        return True
    for key, allowed in constraints.items():
        if key not in shape:
            continue
        if isinstance(allowed, list):
            if shape[key] not in allowed:
                return False
        elif shape[key] != allowed:
            return False
    return True


def skipped_dtype_report(
    *,
    impl_id: str,
    dtype: str,
    component: str,
    reference_name: str,
    shape_matrix_id_value: str,
    tolerances: dict[str, dict[str, float]],
    tolerance_scope: str = "elementwise",
    reason: str = "dtype not declared in manifest dtype_support",
) -> dict[str, Any]:
    report = {
        "schema_version": SCHEMA_VERSION,
        "report_id": "",
        "impl_id": impl_id,
        "reference_id": content_id({"name": reference_name}),
        "shape_matrix_id": shape_matrix_id_value,
        "dtype": dtype,
        "tolerances": tolerances[dtype],
        "results": [],
        "nan_inf": {"status": "skipped"},
        "determinism": {},
        "shortcut_flags": {},
        "status": "skipped",
        "unavailable_reasons": {"dtype": reason},
        "extensions": {
            "component": component,
            "tolerance_scope": tolerance_scope,
        },
    }
    report["report_id"] = _report_id(report)
    return report


def evaluate_dtype(
    *,
    impl_id: str,
    dtype: str,
    candidate: Callable,
    seed: int = 0,
    shapes: list[dict[str, Any]] | None = None,
    distributions: list[str] | None = None,
    reference: Callable | None = None,
    inputs: Callable[..., tuple] | None = None,
    call_kwargs: Callable[[dict[str, Any]], dict[str, Any]] | None = None,
    tolerances: dict[str, dict[str, float]] | None = None,
    input_names: tuple[str, ...] = ("q", "k", "v"),
    component: str = "attention",
    reference_name: str = REFERENCE_ID,
    shape_matrix_id_value: str | None = None,
    tolerance_scope: str = "elementwise",
    unsupported_shapes: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Run the full shape × distribution gate for one dtype."""
    require_torch()
    shapes = shapes or SHAPES
    distributions = distributions or DISTRIBUTIONS
    reference_fn = reference or reference_attention
    inputs_fn = inputs or _inputs
    kwargs_fn = call_kwargs or (
        lambda shape: {"causal": shape["causal"], "scale": 1.0 / math.sqrt(shape["D"])}
    )
    tolerance_table = tolerances or DTYPE_TOLERANCES
    results: list[dict[str, Any]] = []
    flags: dict[str, Any] = {}
    determinism: dict[str, Any] = {}
    all_skipped = True

    for shape_index, shape in enumerate(shapes):
        unsupported_reason = (unsupported_shapes or {}).get(shape["shape_id"])
        if unsupported_reason:
            for distribution_index, distribution in enumerate(distributions):
                results.append(
                    {
                        "shape_id": shape["shape_id"],
                        "distribution": distribution,
                        "dtype": dtype,
                        "seed": seed + shape_index * 100 + distribution_index,
                        "status": "skipped",
                        "reason": unsupported_reason,
                        "max_abs_diff": None,
                        "max_rel_diff": None,
                        "shortcut_flags": {},
                    }
                )
            continue
        for distribution_index, distribution in enumerate(distributions):
            case_seed = seed + shape_index * 100 + distribution_index
            tensors = inputs_fn(shape, distribution, case_seed, dtype)
            kwargs = kwargs_fn(shape)
            reference_out = reference_fn(*tensors, **kwargs)
            candidate_out = candidate(*tensors, **kwargs)
            case = {
                "shape_id": shape["shape_id"],
                "distribution": distribution,
                "dtype": dtype,
                "seed": case_seed,
                "status": "passed",
                "max_abs_diff": None,
                "max_rel_diff": None,
                "shortcut_flags": {},
            }
            if not _finite(reference_out):
                case["status"] = "skipped"
                case["reason"] = "reference produced non-finite values for this dtype"
            elif not _finite(candidate_out):
                case["status"] = "failed"
                case["reason"] = "candidate produced NaN or Inf"
            else:
                passed, max_abs, max_rel = _passes(
                    candidate_out,
                    reference_out,
                    dtype,
                    tolerance_table,
                    tolerance_scope,
                )
                case["max_abs_diff"] = max_abs
                case["max_rel_diff"] = max_rel
                case["status"] = "passed" if passed else "failed"
                case["shortcut_flags"] = _shortcut(
                    candidate,
                    tensors,
                    kwargs,
                    reference=reference_fn,
                    input_names=input_names,
                    dtype=dtype,
                )
                flags.update(
                    {
                        f"{shape['shape_id']}/{distribution}/{name}": value
                        for name, value in case["shortcut_flags"].items()
                    }
                )
                if distribution == "normal":
                    digests = [_digest(candidate_out)]
                    for _ in range(2):
                        digests.append(_digest(candidate(*tensors, **kwargs)))
                    determinism[shape["shape_id"]] = {
                        "status": "passed" if len(set(digests)) == 1 else "failed",
                        "runs": 3,
                        "hashes": digests,
                    }
            all_skipped = False
            results.append(case)

    if any(case["status"] == "error" for case in results):
        status = "error"
    elif any(case["status"] == "failed" for case in results):
        status = "failed"
    elif any(flag for flag in flags.values()):
        status = "failed"
    elif any(item["status"] == "failed" for item in determinism.values()):
        status = "failed"
    elif all_skipped:
        status = "skipped"
    elif all(case["status"] in {"passed", "skipped"} for case in results):
        status = "passed"
    else:
        status = "failed"

    skipped_cases = {
        f"{case['shape_id']}/{case['distribution']}": case.get("reason", "skipped")
        for case in results
        if case["status"] == "skipped"
    }

    report = {
        "schema_version": SCHEMA_VERSION,
        "report_id": "",
        "impl_id": impl_id,
        "reference_id": content_id({"name": reference_name}),
        "shape_matrix_id": shape_matrix_id_value or _attention_shape_matrix_id(seed),
        "dtype": dtype,
        "tolerances": tolerance_table[dtype],
        "results": results,
        "nan_inf": {
            "status": "failed"
            if any(case.get("reason", "").find("NaN") >= 0 for case in results)
            else "passed"
        },
        "determinism": determinism,
        "shortcut_flags": flags,
        "status": status,
        "unavailable_reasons": (
            {} if status != "skipped" and not skipped_cases
            else (skipped_cases or {"all": "all cases skipped"})
        ),
        "extensions": {
            "component": component,
            "tolerance_scope": tolerance_scope,
        },
    }
    report["report_id"] = _report_id(report)
    return report


def _attention_shape_matrix_id(seed: int = 0) -> str:
    return content_id(
        {
            "component": "attention",
            "shapes": SHAPES,
            "dtypes": sorted(DTYPE_TOLERANCES),
            "distributions": DISTRIBUTIONS,
            "seed": seed,
            "reference_id": REFERENCE_ID,
        }
    )


def _report_id(report: dict[str, Any]) -> str:
    payload = {key: value for key, value in report.items() if key != "report_id"}
    return content_id(payload)


def validate_report(report: dict[str, Any]) -> dict[str, Any]:
    if report.get("schema_version") != SCHEMA_VERSION:
        raise ValueError("bad correctness report schema")
    expected = _report_id(report)
    if report.get("report_id") != expected:
        raise ValueError("correctness report hash mismatch")
    if report.get("status") == "passed":
        for case in report["results"]:
            if case["status"] not in {"passed", "skipped"}:
                raise ValueError("passed report contains failed or errored case")
            if case["status"] == "skipped" and not case.get("reason"):
                raise ValueError("skipped case requires a reason")
    return report
