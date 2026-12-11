"""Attention correctness gate @1.

The gate compares a candidate invocation against a versioned PyTorch SDPA math
reference. Timing is never allowed to consume a candidate that has not passed.
"""

from __future__ import annotations

import hashlib
from typing import Any, Callable

from .canonical import content_id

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
DISTRIBUTIONS = [
    "normal",
    "large_magnitude",
    "near_zero",
    "negative",
    "nonuniform",
    "boundary_values",
]
_BOUNDARY_VALUES = [-8.0, -1.0, -(2.0**-10), 0.0, 2.0**-10, 1.0, 8.0]


def _require_torch() -> None:
    if torch is None:
        raise RuntimeError("torch is required for the correctness gate")


def _torch_dtype(name: str):
    _require_torch()
    return {"fp32": torch.float32, "fp16": torch.float16, "bf16": torch.bfloat16}[name]


def _device() -> str:
    _require_torch()
    return "cuda" if torch.cuda.is_available() else "cpu"


def _generator(seed: int):
    _require_torch()
    device = _device()
    generator = torch.Generator(device=device)
    generator.manual_seed(seed)
    return generator


def _generate(distribution: str, shape: tuple[int, ...], seed: int, dtype: str):
    _require_torch()
    generator = _generator(seed)
    device = _device()
    count = 1
    for dim in shape:
        count *= dim
    if distribution == "normal":
        values = torch.randn(shape, generator=generator, device=device)
    elif distribution == "large_magnitude":
        values = torch.randn(shape, generator=generator, device=device) * 4.0
    elif distribution == "near_zero":
        values = torch.randn(shape, generator=generator, device=device) * 1e-3
    elif distribution == "negative":
        values = -torch.randn(shape, generator=generator, device=device).abs() - 1e-3
    elif distribution == "nonuniform":
        base = torch.randn(shape, generator=generator, device=device)
        flat = base.reshape(-1)
        indices = torch.arange(count, device=device)
        mixed = torch.where(
            indices % 2 == 0, flat * 0.5 - 4.0, flat * 2.0 + 4.0
        )
        values = mixed.reshape(shape)
    elif distribution == "boundary_values":
        cycle = torch.tensor(_BOUNDARY_VALUES, device=device, dtype=torch.float32)
        indices = torch.arange(count, device=device) % len(_BOUNDARY_VALUES)
        values = cycle[indices].reshape(shape)
    else:
        raise ValueError(f"unknown distribution: {distribution}")
    return values.to(_torch_dtype(dtype))


def _inputs(shape: dict[str, Any], distribution: str, seed: int, dtype: str):
    b, hq, hkv, lq, lkv, d = (
        shape["B"],
        shape["Hq"],
        shape["Hkv"],
        shape["Lq"],
        shape["Lkv"],
        shape["D"],
    )
    q = _generate(distribution, (b, hq, lq, d), seed, dtype)
    k = _generate(distribution, (b, hkv, lkv, d), seed + 1, dtype)
    v = _generate(distribution, (b, hkv, lkv, d), seed + 2, dtype)
    return q, k, v


def generate_attention_inputs(
    shape: dict[str, Any], distribution: str, seed: int, dtype: str
):
    """Public wrapper used by the measurement protocol."""
    return _inputs(shape, distribution, seed, dtype)


def reference_attention(q, k, v, *, causal: bool, scale: float | None = None):
    """PyTorch SDPA math backend in fp32, cast back to the candidate dtype."""
    _require_torch()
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


def _finite(tensor) -> bool:
    return bool(torch.isfinite(tensor).all().item())


def _digest(tensor) -> str:
    raw = tensor.detach().contiguous().cpu().view(torch.uint8).numpy().tobytes()
    return hashlib.sha256(raw).hexdigest()


def _max_abs(left, right) -> float:
    return float((left.float() - right.float()).abs().max().item())


def _passes(candidate, reference, dtype: str) -> tuple[bool, float, float]:
    tolerance = DTYPE_TOLERANCES[dtype]
    diff = (candidate.float() - reference.float()).abs()
    allowed = tolerance["atol"] + tolerance["rtol"] * reference.float().abs()
    passed = bool((diff <= allowed).all().item())
    max_abs = float(diff.max().item())
    max_rel = float((diff / reference.float().abs().clamp_min(1e-12)).max().item())
    return passed, max_abs, max_rel


def _shortcut(
    candidate: Callable, inputs: tuple, *, causal: bool, scale: float | None, dtype: str
) -> dict[str, Any]:
    """Detect implementations that ignore an input or the effective mask."""
    q, k, v = inputs
    base_ref = reference_attention(q, k, v, causal=causal, scale=scale)
    base_cand = candidate(q, k, v, causal=causal, scale=scale)
    flags: dict[str, Any] = {}

    for name, index in (("q", 0), ("k", 1), ("v", 2)):
        perturbed = list(inputs)
        moved = perturbed[index].clone()
        moved.view(-1)[0] += 4.0
        perturbed[index] = moved
        ref_delta = _max_abs(
            base_ref,
            reference_attention(*perturbed, causal=causal, scale=scale),
        )
        cand_delta = _max_abs(
            base_cand, candidate(*perturbed, causal=causal, scale=scale)
        )
        flags[f"{name}_ignored"] = bool(ref_delta > 1e-6 and cand_delta == 0.0)

    if causal:
        ref_delta = _max_abs(
            base_ref, reference_attention(q, k, v, causal=False, scale=scale)
        )
        cand_delta = _max_abs(
            base_cand, candidate(q, k, v, causal=False, scale=scale)
        )
        flags["mask_ignored"] = bool(ref_delta > 1e-6 and cand_delta == 0.0)
    else:
        flags["mask_ignored"] = False

    return flags


def evaluate_dtype(
    *,
    impl_id: str,
    dtype: str,
    candidate: Callable,
    seed: int = 0,
    shapes: list[dict[str, Any]] | None = None,
    distributions: list[str] | None = None,
) -> dict[str, Any]:
    """Run the full shape × distribution gate for one dtype."""
    _require_torch()
    shapes = shapes or SHAPES
    distributions = distributions or DISTRIBUTIONS
    results: list[dict[str, Any]] = []
    flags: dict[str, Any] = {}
    determinism: dict[str, Any] = {}
    all_skipped = True

    for shape_index, shape in enumerate(shapes):
        scale = 1.0 / (shape["D"] ** 0.5)
        for distribution_index, distribution in enumerate(distributions):
            case_seed = seed + shape_index * 100 + distribution_index
            q, k, v = _inputs(shape, distribution, case_seed, dtype)
            reference = reference_attention(q, k, v, causal=shape["causal"], scale=scale)
            candidate_out = candidate(
                q, k, v, causal=shape["causal"], scale=scale
            )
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
            if not _finite(reference):
                case["status"] = "error"
                case["reason"] = "reference produced non-finite values"
            elif not _finite(candidate_out):
                case["status"] = "failed"
                case["reason"] = "candidate produced NaN or Inf"
            else:
                passed, max_abs, max_rel = _passes(candidate_out, reference, dtype)
                case["max_abs_diff"] = max_abs
                case["max_rel_diff"] = max_rel
                case["status"] = "passed" if passed else "failed"
                case["shortcut_flags"] = _shortcut(
                    candidate, (q, k, v), causal=shape["causal"], scale=scale, dtype=dtype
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
                        digests.append(
                            _digest(
                                candidate(
                                    q, k, v, causal=shape["causal"], scale=scale
                                )
                            )
                        )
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
    else:
        status = "passed"

    report = {
        "schema_version": SCHEMA_VERSION,
        "report_id": "",
        "impl_id": impl_id,
        "reference_id": content_id({"name": REFERENCE_ID}),
        "shape_matrix_id": shape_matrix_id(),
        "dtype": dtype,
        "tolerances": DTYPE_TOLERANCES[dtype],
        "results": results,
        "nan_inf": {
            "status": "failed"
            if any(case.get("reason", "").find("NaN") >= 0 for case in results)
            else "passed"
        },
        "determinism": determinism,
        "shortcut_flags": flags,
        "status": status,
        "unavailable_reasons": {} if status != "skipped" else {"all": "all cases skipped"},
    }
    report["report_id"] = _report_id(report)
    return report


def shape_matrix_id(seed: int = 0) -> str:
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
            if case["status"] != "passed":
                raise ValueError("passed report contains non-passed case")
    return report
