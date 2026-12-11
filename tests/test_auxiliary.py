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
            "impl_id": "a" * 64,
            "source_commit": "0" * 40,
            "builder_digest": "docker:sha256:abc",
            "created_at": "2026-12-11T00:00:00Z",
            "status": "built",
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
            "attribution": {},
            "replay_flags": {},
            "version": "diag@1",
        },
        "diag_id",
    )
    validate_diagnostic_report(report)
    report["tool"] = "ncu"
    with pytest.raises(ContractError):
        validate_diagnostic_report(report)


def test_rule_hit_status_enum():
    validate_rule_hit(
        {"rule_id": "r1", "rule_version": "1", "status": "matched", "evidence_refs": []}
    )
    with pytest.raises(ContractError):
        validate_rule_hit(
            {"rule_id": "r1", "rule_version": "1", "status": "maybe", "evidence_refs": []}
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
