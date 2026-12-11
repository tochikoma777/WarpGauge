"""Auxiliary @1 contracts that carry discovery, build and diagnosis evidence.

These validators do not create a second source of truth; they only check shape,
enum and content-id rules from ``docs/设计方案.md`` §3.4.
"""

from __future__ import annotations

import re
from typing import Any

from .canonical import content_id
from .errors import ContractError

_HASH_RE = re.compile(r"^[0-9a-f]{64}$")


def _fail(field: str, message: str) -> None:
    raise ContractError("validation_error", field, message)


def _object(value: Any, field: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        _fail(field, "expected object")
    return value


def _fields(payload: dict[str, Any], required: set[str], name: str) -> None:
    unknown = set(payload) - required
    if unknown:
        _fail(name, f"unknown field(s): {sorted(unknown)}")
    missing = required - set(payload)
    if missing:
        _fail(name, f"missing field(s): {sorted(missing)}")


def _string(value: Any, field: str, nullable: bool = False) -> None:
    if value is None and nullable:
        return
    if not isinstance(value, str) or not value:
        _fail(field, "expected non-empty string")


def _hash(value: Any, field: str) -> None:
    if not isinstance(value, str) or not _HASH_RE.fullmatch(value):
        _fail(field, "expected 64 lowercase hex characters")


def _content_id(payload: dict[str, Any], id_field: str) -> str:
    return content_id({key: value for key, value in payload.items() if key != id_field})


CANDIDATE_FIELDS = {
    "candidate_id",
    "source_url",
    "source_type",
    "fixed_commit",
    "license",
    "retrieved_at",
    "hardware",
    "dtype",
    "claimed_metrics",
    "gate_status",
}


def validate_candidate_card(payload: dict[str, Any]) -> dict[str, Any]:
    payload = _object(payload, "candidate_card")
    _fields(payload, CANDIDATE_FIELDS, "candidate_card")
    _hash(payload["candidate_id"], "candidate_id")
    for field in ("source_url", "source_type", "fixed_commit", "retrieved_at", "hardware", "dtype", "gate_status"):
        _string(payload[field], field)
    _string(payload["license"], "license")
    metrics = payload["claimed_metrics"]
    if not isinstance(metrics, list):
        _fail("claimed_metrics", "expected array")
    for index, metric in enumerate(metrics):
        metric = _object(metric, f"claimed_metrics[{index}]")
        if metric.get("reproduction_status") != "unreproduced":
            _fail(
                f"claimed_metrics[{index}].reproduction_status",
                "author claims must be marked unreproduced",
            )
    if payload["candidate_id"] != _content_id(payload, "candidate_id"):
        raise ContractError("hash_mismatch", "candidate_id", "does not match content")
    return payload


BUILD_FIELDS = {
    "build_artifact_id",
    "impl_id",
    "source_commit",
    "builder_digest",
    "created_at",
    "status",
}


def validate_build_artifact(payload: dict[str, Any]) -> dict[str, Any]:
    payload = _object(payload, "build_artifact")
    _fields(payload, BUILD_FIELDS, "build_artifact")
    _hash(payload["build_artifact_id"], "build_artifact_id")
    _hash(payload["impl_id"], "impl_id")
    _string(payload["source_commit"], "source_commit", nullable=True)
    _string(payload["builder_digest"], "builder_digest")
    _string(payload["created_at"], "created_at")
    if payload["status"] not in {"built", "failed", "skipped"}:
        _fail("status", "expected built / failed / skipped")
    if payload["build_artifact_id"] != _content_id(payload, "build_artifact_id"):
        raise ContractError("hash_mismatch", "build_artifact_id", "does not match content")
    return payload


DIAGNOSTIC_FIELDS = {
    "diag_id",
    "run_id",
    "tool",
    "window_filter",
    "metrics",
    "rule_hits",
    "attribution",
    "replay_flags",
    "version",
}


def validate_diagnostic_report(payload: dict[str, Any]) -> dict[str, Any]:
    payload = _object(payload, "diagnostic_report")
    _fields(payload, DIAGNOSTIC_FIELDS, "diagnostic_report")
    _hash(payload["diag_id"], "diag_id")
    _string(payload["run_id"], "run_id")
    _string(payload["tool"], "tool")
    if not isinstance(payload["window_filter"], dict):
        _fail("window_filter", "expected object")
    if not isinstance(payload["metrics"], dict):
        _fail("metrics", "expected object")
    if not isinstance(payload["rule_hits"], list):
        _fail("rule_hits", "expected array")
    if not isinstance(payload["attribution"], dict):
        _fail("attribution", "expected object")
    if not isinstance(payload["replay_flags"], dict):
        _fail("replay_flags", "expected object")
    _string(payload["version"], "version")
    if payload["diag_id"] != _content_id(payload, "diag_id"):
        raise ContractError("hash_mismatch", "diag_id", "does not match content")
    return payload


RULE_FIELDS = {"rule_id", "rule_version", "status", "evidence_refs"}


def validate_rule_hit(payload: dict[str, Any]) -> dict[str, Any]:
    payload = _object(payload, "rule_hit")
    _fields(payload, RULE_FIELDS, "rule_hit")
    _string(payload["rule_id"], "rule_id")
    _string(payload["rule_version"], "rule_version")
    if payload["status"] not in {"matched", "not_matched", "not_evaluated"}:
        _fail("status", "expected matched / not_matched / not_evaluated")
    if not isinstance(payload["evidence_refs"], list):
        _fail("evidence_refs", "expected array")
    return payload


SHAPE_MATRIX_FIELDS = {
    "matrix_id",
    "component",
    "shapes",
    "dtypes",
    "alignment",
    "distributions",
    "seed",
    "input_trace_hash",
}


def validate_shape_matrix(payload: dict[str, Any]) -> dict[str, Any]:
    payload = _object(payload, "shape_matrix")
    _fields(payload, SHAPE_MATRIX_FIELDS, "shape_matrix")
    _hash(payload["matrix_id"], "matrix_id")
    _string(payload["component"], "component")
    if not isinstance(payload["shapes"], list) or not payload["shapes"]:
        _fail("shapes", "expected non-empty array")
    if not isinstance(payload["dtypes"], list) or not payload["dtypes"]:
        _fail("dtypes", "expected non-empty array")
    if not isinstance(payload["alignment"], dict):
        _fail("alignment", "expected object")
    if not isinstance(payload["distributions"], list) or not payload["distributions"]:
        _fail("distributions", "expected non-empty array")
    if not isinstance(payload["seed"], int) or isinstance(payload["seed"], bool) or payload["seed"] < 0:
        _fail("seed", "expected non-negative integer")
    _hash(payload["input_trace_hash"], "input_trace_hash")
    if payload["matrix_id"] != _content_id(payload, "matrix_id"):
        raise ContractError("hash_mismatch", "matrix_id", "does not match content")
    return payload
