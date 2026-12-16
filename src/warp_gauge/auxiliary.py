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


def _finite(value: Any, field: str) -> None:
    if isinstance(value, float) and (value != value or value in (float("inf"), float("-inf"))):
        _fail(field, "expected finite JSON value")
    if isinstance(value, dict):
        for key, child in value.items():
            _finite(child, f"{field}.{key}")
    elif isinstance(value, list):
        for index, child in enumerate(value):
            _finite(child, f"{field}[{index}]")


def _string_list(value: Any, field: str, *, allow_empty: bool = False) -> None:
    if not isinstance(value, list):
        _fail(field, "expected array")
    if not value and not allow_empty:
        _fail(field, "expected non-empty array")
    for index, item in enumerate(value):
        _string(item, f"{field}[{index}]")
    if len(value) != len(set(value)):
        _fail(field, "elements must be unique")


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
CANDIDATE_OPTIONAL_FIELDS = {"visibility", "extensions"}
CANDIDATE_GATE_STATUSES = {"pending", "approved", "rejected"}
VISIBILITIES = {"public", "private", "closed"}


def normalize_candidate_card(payload: dict[str, Any]) -> dict[str, Any]:
    payload = _object(payload, "candidate_card")
    allowed = CANDIDATE_FIELDS | CANDIDATE_OPTIONAL_FIELDS
    unknown = set(payload) - allowed
    if unknown:
        _fail("candidate_card", f"unknown field(s): {sorted(unknown)}")
    missing = CANDIDATE_FIELDS - set(payload)
    if missing:
        _fail("candidate_card", f"missing field(s): {sorted(missing)}")
    normalized = dict(payload)
    extensions_raw = payload.get("extensions", {})
    if "visibility" not in payload:
        normalized["visibility"] = (
            "private"
            if isinstance(extensions_raw, dict) and "local_cuda" in extensions_raw
            else "public"
        )
    normalized.setdefault("extensions", {})
    for field in ("source_url", "source_type", "fixed_commit", "retrieved_at", "hardware", "dtype", "gate_status"):
        _string(normalized[field], field)
    _string(normalized["license"], "license")
    if normalized["gate_status"] not in CANDIDATE_GATE_STATUSES:
        _fail("gate_status", "expected pending / approved / rejected")
    if normalized["visibility"] not in VISIBILITIES:
        _fail("visibility", "expected public / private / closed")
    if not isinstance(normalized["extensions"], dict):
        _fail("extensions", "expected object")
    metrics = normalized["claimed_metrics"]
    if not isinstance(metrics, list):
        _fail("claimed_metrics", "expected array")
    for index, metric in enumerate(metrics):
        metric = _object(metric, f"claimed_metrics[{index}]")
        if metric.get("reproduction_status") != "unreproduced":
            _fail(
                f"claimed_metrics[{index}].reproduction_status",
                "author claims must be marked unreproduced",
            )
    _finite(normalized["extensions"], "extensions")
    return normalized


def validate_candidate_card(payload: dict[str, Any]) -> dict[str, Any]:
    normalized = normalize_candidate_card(payload)
    _hash(normalized["candidate_id"], "candidate_id")
    if normalized["candidate_id"] != _content_id(normalized, "candidate_id"):
        raise ContractError("hash_mismatch", "candidate_id", "does not match content")
    return normalized



GATE_DECISION_FIELDS = {
    "decision_id",
    "candidate_id",
    "decision",
    "reason",
    "decided_at",
    "decided_by",
}
GATE_DECISIONS = {"pending", "approved", "rejected"}


def normalize_gate_decision(payload: dict[str, Any]) -> dict[str, Any]:
    payload = _object(payload, "gate_decision")
    _fields(payload, GATE_DECISION_FIELDS, "gate_decision")
    _hash(payload["candidate_id"], "candidate_id")
    if payload["decision"] not in GATE_DECISIONS:
        _fail("decision", "expected pending / approved / rejected")
    _string(payload["decided_at"], "decided_at")
    _string(payload["decided_by"], "decided_by")
    if payload["decision"] == "rejected":
        _string(payload["reason"], "reason")
    else:
        if payload["reason"] is not None:
            _fail("reason", "approved / pending decisions must have null reason")
        _string(payload["reason"], "reason", nullable=True)
    return payload


def validate_gate_decision(payload: dict[str, Any]) -> dict[str, Any]:
    payload = normalize_gate_decision(payload)
    _hash(payload["decision_id"], "decision_id")
    if payload["decision_id"] != _content_id(payload, "decision_id"):
        raise ContractError("hash_mismatch", "decision_id", "does not match content")
    return payload



BUILD_FIELDS = {
    "build_artifact_id",
    "candidate_id",
    "impl_id",
    "source_commit",
    "builder_digest",
    "created_at",
    "status",
    "build_mode",
    "artifact_hash",
    "reason",
}


def validate_build_artifact(payload: dict[str, Any]) -> dict[str, Any]:
    payload = _object(payload, "build_artifact")
    unknown = set(payload) - (BUILD_FIELDS | {"extensions"})
    if unknown:
        _fail("build_artifact", f"unknown field(s): {sorted(unknown)}")
    missing = BUILD_FIELDS - set(payload)
    if missing:
        _fail("build_artifact", f"missing field(s): {sorted(missing)}")
    if "extensions" in payload:
        extensions = payload["extensions"]
        if not isinstance(extensions, dict):
            _fail("extensions", "expected object")
        _finite(extensions, "extensions")
    _hash(payload["build_artifact_id"], "build_artifact_id")
    _hash(payload["candidate_id"], "candidate_id")
    _hash(payload["impl_id"], "impl_id")
    _string(payload["source_commit"], "source_commit", nullable=True)
    _string(payload["builder_digest"], "builder_digest")
    _string(payload["created_at"], "created_at")
    if payload["status"] not in {"built", "failed", "skipped"}:
        _fail("status", "expected built / failed / skipped")
    if payload["build_mode"] not in {"source", "binary"}:
        _fail("build_mode", "expected source / binary")
    if payload["status"] == "built":
        _hash(payload["artifact_hash"], "artifact_hash")
        if payload["reason"] is not None:
            _fail("reason", "built artifacts must have null reason")
    else:
        if payload["artifact_hash"] is not None:
            _fail("artifact_hash", "failed / skipped artifacts must have null artifact_hash")
        _string(payload["reason"], "reason")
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
    "status",
    "reason",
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
    for index, hit in enumerate(payload["rule_hits"]):
        validate_rule_hit(hit)
    if not isinstance(payload["attribution"], dict):
        _fail("attribution", "expected object")
    _string(payload["attribution"].get("summary"), "attribution.summary")
    if "rule_ids" in payload["attribution"]:
        _string_list(payload["attribution"]["rule_ids"], "attribution.rule_ids", allow_empty=True)
    if not isinstance(payload["replay_flags"], dict):
        _fail("replay_flags", "expected object")
    if payload["status"] not in {"available", "not_available"}:
        _fail("status", "expected available / not_available")
    if payload["status"] == "available":
        if payload["reason"] is not None:
            _fail("reason", "available reports must have null reason")
    else:
        _string(payload["reason"], "reason")
    _string(payload["version"], "version")
    for field in ("window_filter", "metrics", "attribution", "replay_flags"):
        _finite(payload[field], field)
    if payload["diag_id"] != _content_id(payload, "diag_id"):
        raise ContractError("hash_mismatch", "diag_id", "does not match content")
    return payload


RULE_FIELDS = {"rule_id", "rule_version", "status", "evidence_refs", "message"}


def validate_rule_hit(payload: dict[str, Any]) -> dict[str, Any]:
    payload = _object(payload, "rule_hit")
    _fields(payload, RULE_FIELDS, "rule_hit")
    _string(payload["rule_id"], "rule_id")
    _string(payload["rule_version"], "rule_version")
    if payload["status"] not in {"matched", "not_matched", "not_evaluated"}:
        _fail("status", "expected matched / not_matched / not_evaluated")
    _string_list(
        payload["evidence_refs"],
        "evidence_refs",
        allow_empty=payload["status"] == "not_evaluated",
    )
    _string(payload["message"], "message")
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
