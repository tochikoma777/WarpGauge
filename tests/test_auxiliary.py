import pytest

from warp_gauge.auxiliary import (
    validate_build_artifact,
    validate_candidate_card,
    validate_diagnostic_report,
    validate_rule_hit,
    validate_shape_matrix,
)
from warp_gauge.canonical import content_id
from warp_gauge.errors import ContractError


def seal(payload, field):
    payload[field] = content_id({key: value for key, value in payload.items() if key != field})
    return payload


def test_candidate_card_requires_unreproduced_claims():
    card = seal(
        {
            "candidate_id": "",
            "source_url": "https://example.invalid/repo",
            "source_type": "github",
            "fixed_commit": "0" * 40,
            "license": "Apache-2.0",
            "retrieved_at": "2026-12-11T00:00:00Z",
            "hardware": "RTX 5060",
            "dtype": "fp16",
            "claimed_metrics": [{"name": "latency", "value": 1.0, "reproduction_status": "unreproduced"}],
            "gate_status": "pending",
            "visibility": "public",
            "extensions": {},
        },
        "candidate_id",
    )
    validate_candidate_card(card)
    card["claimed_metrics"][0]["reproduction_status"] = "reproduced"
    with pytest.raises(ContractError):
        validate_candidate_card(card)


def test_build_artifact_is_content_addressed():
    artifact = seal(
        {
            "build_artifact_id": "",
            "candidate_id": "b" * 64,
            "impl_id": "a" * 64,
            "source_commit": "0" * 40,
            "builder_digest": "sha256:" + "d" * 64,
            "created_at": "2026-12-11T00:00:00Z",
            "status": "built",
            "build_mode": "source",
            "artifact_hash": "c" * 64,
            "reason": None,
        },
        "build_artifact_id",
    )
    validate_build_artifact(artifact)
    artifact["status"] = "unknown"
    with pytest.raises(ContractError):
        validate_build_artifact(artifact)


def test_diagnostic_report_is_content_addressed():
    report = seal(
        {
            "diag_id": "",
            "run_id": "01a265a7-5157-72a1-9830-3b460943ceb9",
            "tool": "nsys",
            "window_filter": {},
            "metrics": {},
            "rule_hits": [],
            "attribution": {"summary": "not available", "rule_ids": []},
            "replay_flags": {},
            "status": "not_available",
            "reason": "nsys not found on PATH",
            "version": "diag@1",
        },
        "diag_id",
    )
    validate_diagnostic_report(report)
    report["tool"] = "ncu"
    with pytest.raises(ContractError):
        validate_diagnostic_report(report)


def test_diagnostic_report_requires_reason_when_unavailable():
    report = seal(
        {
            "diag_id": "",
            "run_id": "01a265a7-5157-72a1-9830-3b460943ceb9",
            "tool": "nsys",
            "window_filter": {},
            "metrics": {},
            "rule_hits": [],
            "attribution": {"summary": "unavailable"},
            "replay_flags": {},
            "status": "not_available",
            "reason": None,
            "version": "diag@1",
        },
        "diag_id",
    )
    with pytest.raises(ContractError):
        validate_diagnostic_report(report)


def test_diagnostic_report_rejects_unknown_fields():
    report = seal(
        {
            "diag_id": "",
            "run_id": "01a265a7-5157-72a1-9830-3b460943ceb9",
            "tool": "cuda_events",
            "window_filter": {},
            "metrics": {},
            "rule_hits": [],
            "attribution": {"summary": "ok"},
            "replay_flags": {},
            "status": "available",
            "reason": None,
            "version": "2.11",
            "unexpected": True,
        },
        "diag_id",
    )
    with pytest.raises(ContractError):
        validate_diagnostic_report(report)


def test_rule_hit_status_enum():
    validate_rule_hit(
        {
            "rule_id": "r1",
            "rule_version": "1",
            "status": "matched",
            "evidence_refs": ["metrics.value"],
            "message": "value above threshold",
        }
    )
    with pytest.raises(ContractError):
        validate_rule_hit(
            {
                "rule_id": "r1",
                "rule_version": "1",
                "status": "maybe",
                "evidence_refs": [],
                "message": "unknown",
            }
        )


def test_rule_hit_requires_evidence_when_evaluated():
    with pytest.raises(ContractError):
        validate_rule_hit(
            {
                "rule_id": "r1",
                "rule_version": "1",
                "status": "matched",
                "evidence_refs": [],
                "message": "missing evidence",
            }
        )
    validate_rule_hit(
        {
            "rule_id": "r1",
            "rule_version": "1",
            "status": "not_evaluated",
            "evidence_refs": [],
            "message": "metric not available",
        }
    )


def test_shape_matrix_is_content_addressed():
    matrix = seal(
        {
            "matrix_id": "",
            "component": "attention",
            "shapes": [{"B": 1, "Hq": 1, "Hkv": 1, "Lq": 1, "Lkv": 1, "D": 64}],
            "dtypes": ["fp32"],
            "alignment": {},
            "distributions": ["normal"],
            "seed": 0,
            "input_trace_hash": "b" * 64,
        },
        "matrix_id",
    )
    validate_shape_matrix(matrix)
    matrix["seed"] = 1
    with pytest.raises(ContractError):
        validate_shape_matrix(matrix)
