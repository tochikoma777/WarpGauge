import json

from fastapi.testclient import TestClient

from warp_gauge.api import create_app
from warp_gauge.canonical import content_id
from warp_gauge.diagnosis import DiagnosticStore, build_report
from warp_gauge.records import RecordStore, new_record
from warp_gauge.retrieval import (
    BuildStore,
    CandidateStore,
    GateDecisionStore,
    seal_candidate,
    seal_gate_decision,
)

HASH = "a" * 64


def make_record(*, visibility: str, rounds: int = 5, impl_id: str = HASH) -> dict:
    samples = [
        {"iteration": i, "elapsed_ms": 1.0 + r * 0.1 + i * 0.01, "round": r}
        for r in range(rounds)
        for i in range(3)
    ]
    return new_record(
        impl_id=impl_id,
        run_class="timing",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=0,
        adapter_version="adapter@1",
        status="succeeded",
        raw_artifacts=[
            {
                "artifact_id": "1" * 64,
                "relative_path": "samples/run.json",
                "size_bytes": 1,
                "media_type": "application/json",
            }
        ],
        samples=samples,
        error_summary=None,
        lineage={
            "source_commit": None,
            "build_artifact_id": None,
            "reference_id": "2" * 64,
            "correctness_report_id": "3" * 64,
            "parent_record_hashes": [],
        },
        extensions={"visibility": visibility, "dtype": "fp32", "component": "attention"},
    )


def make_candidate(*, visibility: str) -> dict:
    return seal_candidate(
        {
            "source_url": f"https://example.invalid/{visibility}",
            "source_type": "github",
            "fixed_commit": "a" * 40,
            "license": "Apache-2.0",
            "retrieved_at": "2026-12-12T00:00:00Z",
            "hardware": "RTX 5060",
            "dtype": "fp16",
            "claimed_metrics": [],
            "gate_status": "pending",
            "visibility": visibility,
            "extensions": {"adapter_version": "triton_attention_fwd@1"},
        }
    )


def make_build(candidate: dict) -> dict:
    payload = {
        "build_artifact_id": "0" * 64,
        "candidate_id": candidate["candidate_id"],
        "impl_id": "a" * 64,
        "source_commit": "a" * 40,
        "builder_digest": "sha256:" + "b" * 64,
        "created_at": "2026-12-12T00:00:00Z",
        "status": "built",
        "build_mode": "source",
        "artifact_hash": "c" * 64,
        "reason": None,
    }
    payload["build_artifact_id"] = content_id(
        {key: value for key, value in payload.items() if key != "build_artifact_id"}
    )
    return payload


def build_client(tmp_path):
    store = RecordStore(tmp_path)
    public = make_record(visibility="public", impl_id="a" * 64)
    private = make_record(visibility="private", impl_id="b" * 64)
    store.append(public)
    store.append(private)
    diagnostics = DiagnosticStore(tmp_path)
    for parent, visibility in ((public, "public"), (private, "private")):
        diagnostic = make_diagnostic_record(parent, visibility=visibility)
        store.append(diagnostic)
        report = build_report(
            run_id=diagnostic["run_id"],
            tool="cuda_events",
            version="2.11.0",
            window_filter={"kind": "post_warmup", "iterations": 3},
            metrics={
                "kernel_time_share": 0.8,
                "launch_overhead_ms_per_iteration": 0.02,
            },
            status="available",
            reason=None,
        )
        diagnostics.append(report)
    (tmp_path / "manifests.jsonl").write_text(
        json.dumps(
            {
                "impl_id": "a" * 64,
                "manifest": {"name": "public", "visibility": "public"},
            }
        )
        + "\n"
        + json.dumps(
            {
                "impl_id": "b" * 64,
                "manifest": {"name": "private", "visibility": "private"},
            }
        )
        + "\n",
        encoding="utf-8",
    )
    candidates = CandidateStore(tmp_path)
    decisions = GateDecisionStore(tmp_path)
    builds = BuildStore(tmp_path)
    public_candidate = make_candidate(visibility="public")
    private_candidate = make_candidate(visibility="private")
    candidates.append(public_candidate)
    candidates.append(private_candidate)
    decisions.append(
        seal_gate_decision(
            candidate_id=public_candidate["candidate_id"],
            decision="approved",
            reason=None,
            decided_at="2026-12-12T00:00:00Z",
            decided_by="负责人",
        )
    )
    decisions.append(
        seal_gate_decision(
            candidate_id=private_candidate["candidate_id"],
            decision="rejected",
            reason="private review rejected",
            decided_at="2026-12-12T00:00:00Z",
            decided_by="负责人",
        )
    )
    builds.append(make_build(public_candidate))
    builds.append(make_build(private_candidate))
    return TestClient(create_app(tmp_path)), public, private


def make_diagnostic_record(parent: dict, *, visibility: str) -> dict:
    return new_record(
        impl_id=parent["impl_id"],
        run_class="timeline",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=0,
        adapter_version="adapter@1",
        status="succeeded",
        raw_artifacts=[
            {
                "artifact_id": "1" * 64,
                "relative_path": f"runs/{parent['run_id']}/timeline.json",
                "size_bytes": 1,
                "media_type": "application/json",
            }
        ],
        samples=[{"iteration": 0, "kernel_ms": 1.0}],
        error_summary=None,
        lineage={
            "source_commit": None,
            "build_artifact_id": None,
            "reference_id": "2" * 64,
            "correctness_report_id": "3" * 64,
            "parent_record_hashes": [parent["record_hash"]],
        },
        extensions={
            "visibility": visibility,
            "component": "attention",
            "dtype": "fp32",
            "parent_run_id": parent["run_id"],
        },
    )


def test_runs_are_filtered_by_visibility(tmp_path):
    client, public, private = build_client(tmp_path)
    visible = client.get("/runs").json()
    assert visible["count"] == 2
    assert public["run_id"] in {run["run_id"] for run in visible["runs"]}
    assert private["run_id"] not in {run["run_id"] for run in visible["runs"]}

    everything = client.get("/runs", params={"include_private": "true"}).json()
    assert everything["count"] == 4


def test_hidden_run_is_404(tmp_path):
    client, _, private = build_client(tmp_path)
    assert client.get(f"/runs/{private['run_id']}").status_code == 404
    assert (
        client.get(
            f"/runs/{private['run_id']}", params={"include_private": "true"}
        ).status_code
        == 200
    )


def test_views_are_derived_and_filtered(tmp_path):
    client, _, _ = build_client(tmp_path)
    assert client.get("/views").json()["count"] == 1
    views = client.get("/views", params={"include_private": "true"}).json()
    assert views["count"] == 2
    for view in views["views"]:
        assert view["status"] == "available"
        assert view["round_count"] == 5


def test_charts_are_read_only_and_filtered(tmp_path):
    client, public, private = build_client(tmp_path)
    public_charts = client.get("/charts").json()
    assert public_charts["count"] == 6
    for chart in public_charts["charts"]:
        assert private["record_hash"] not in chart["source_record_hashes"]

    all_charts = client.get("/charts", params={"include_private": "true"}).json()
    assert any(
        private["record_hash"] in chart["source_record_hashes"]
        for chart in all_charts["charts"]
    )

    public_id = public_charts["charts"][0]["chart_id"]
    private_id = all_charts["charts"][0]["chart_id"]
    assert client.get(f"/charts/{public_id}").status_code == 200
    assert client.get(f"/charts/{private_id}").status_code == 404
    assert (
        client.get(
            f"/charts/{private_id}", params={"include_private": "true"}
        ).status_code
        == 200
    )


def test_coverage_map_is_read_only_and_filters_visibility(tmp_path):
    from warp_gauge.components import COMPONENTS

    client, public, private = build_client(tmp_path)
    public_coverage = client.get("/coverage").json()
    assert public_coverage["component_count"] == len(COMPONENTS)
    assert public_coverage["covered_count"] == 1
    attention = next(
        item
        for item in public_coverage["components"]
        if item["component"] == "attention"
    )
    assert attention["covered"] is True
    assert attention["impl_count"] == 1
    assert attention["impls"][0]["impl_id"] == public["impl_id"]
    assert attention["impls"][0]["visibility"] == "public"
    covered_components = {"attention"}
    empty = next(
        item
        for item in public_coverage["components"]
        if item["component"] not in covered_components
    )
    assert empty["covered"] is False
    assert empty["impl_count"] == 0
    assert empty["run_count"] == 0

    all_coverage = client.get(
        "/coverage", params={"include_private": "true"}
    ).json()
    all_attention = next(
        item
        for item in all_coverage["components"]
        if item["component"] == "attention"
    )
    assert all_attention["impl_count"] == 2
    assert {impl["impl_id"] for impl in all_attention["impls"]} == {
        public["impl_id"],
        private["impl_id"],
    }
    assert any(
        impl["visibility"] == "private" for impl in all_attention["impls"]
    )


def test_manifest_visibility_filter(tmp_path):
    client, _, _ = build_client(tmp_path)
    assert client.get("/manifests").json()["count"] == 1
    assert client.get("/manifests", params={"include_private": "true"}).json()["count"] == 2


def test_diagnosis_is_filtered_by_visibility_and_filters(tmp_path):
    client, public, private = build_client(tmp_path)
    public_diagnoses = client.get("/diagnosis").json()
    assert public_diagnoses["count"] == 1
    entry = public_diagnoses["diagnoses"][0]
    assert entry["parent_run_id"] == public["run_id"]
    assert entry["impl_id"] == public["impl_id"]
    assert entry["visibility"] == "public"
    assert {hit["rule_id"] for hit in entry["rule_hits"]} == {
        "kernel_time_share",
        "launch_overhead",
    }

    everything = client.get("/diagnosis", params={"include_private": "true"}).json()
    assert everything["count"] == 2

    by_run = client.get("/diagnosis", params={"run_id": entry["run_id"]}).json()
    assert by_run["count"] == 1
    by_impl = client.get("/diagnosis", params={"impl_id": public["impl_id"]}).json()
    assert by_impl["count"] == 1
    by_rule = client.get(
        "/diagnosis",
        params={"rule_id": "launch_overhead", "include_private": "true"},
    ).json()
    assert by_rule["count"] == 2
    missing = client.get("/diagnosis", params={"rule_id": "no_such_rule"}).json()
    assert missing["count"] == 0


def test_diagnosis_api_exposes_nsight_metrics_and_rules(tmp_path):
    parent = make_record(visibility="public")
    RecordStore(tmp_path).append(parent)
    diagnostic = new_record(
        impl_id=parent["impl_id"],
        run_class="profiling",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=0,
        adapter_version="adapter@1",
        status="succeeded",
        raw_artifacts=[
            {
                "artifact_id": "1" * 64,
                "relative_path": "runs/diag/profile.json",
                "size_bytes": 1,
                "media_type": "application/json",
            }
        ],
        samples=[{"iteration": 0, "duration_ms": 0.12}],
        error_summary=None,
        lineage={
            "source_commit": None,
            "build_artifact_id": None,
            "reference_id": "2" * 64,
            "correctness_report_id": "3" * 64,
            "parent_record_hashes": [parent["record_hash"]],
        },
        extensions={
            "visibility": "public",
            "component": "attention",
            "dtype": "fp32",
            "tool": "ncu",
            "parent_run_id": parent["run_id"],
        },
    )
    RecordStore(tmp_path).append(diagnostic)
    report = build_report(
        run_id=diagnostic["run_id"],
        tool="ncu",
        version="ncu ver",
        window_filter={"kind": "profiled_launch", "launch_count": 1},
        metrics={
            "kernel_name": "_attention_fwd",
            "duration_ms": 0.12,
            "compute_sm_throughput_pct": 14.5,
            "memory_throughput_pct": 25.0,
            "achieved_occupancy_pct": 8.3,
        },
        status="available",
        reason=None,
    )
    DiagnosticStore(tmp_path).append(report)
    client = TestClient(create_app(tmp_path))
    entries = client.get(
        "/diagnosis", params={"rule_id": "sm_throughput", "include_private": "true"}
    ).json()
    assert entries["count"] == 1
    entry = entries["diagnoses"][0]
    assert entry["tool"] == "ncu"
    assert entry["run_class"] == "profiling"
    assert entry["metrics"]["duration_ms"] == 0.12
    assert entry["metrics"]["compute_sm_throughput_pct"] == 14.5
    assert {hit["rule_id"] for hit in entry["rule_hits"]} >= {
        "sm_throughput",
        "memory_throughput",
        "achieved_occupancy",
    }


def test_failed_diagnostic_run_is_retained(tmp_path):
    failed = new_record(
        impl_id="a" * 64,
        run_class="timeline",
        protocol_id="b" * 64,
        shape_matrix_id="c" * 64,
        input_trace_hash="d" * 64,
        env_fingerprint_id="e" * 64,
        code_version="git:test",
        config_hash="f" * 64,
        seed=0,
        adapter_version="adapter@1",
        status="failed",
        raw_artifacts=[],
        samples=[],
        error_summary={
            "stage": "diagnose",
            "code": "timeline_failed",
            "message": "boom",
        },
        lineage={
            "source_commit": None,
            "build_artifact_id": None,
            "reference_id": None,
            "correctness_report_id": None,
            "parent_record_hashes": [],
        },
        extensions={
            "visibility": "public",
            "component": "attention",
            "tool": "cuda_events",
        },
    )
    RecordStore(tmp_path).append(failed)
    client = TestClient(create_app(tmp_path))
    runs = client.get("/runs", params={"include_private": "true"}).json()["runs"]
    entry = next(item for item in runs if item["run_id"] == failed["run_id"])
    assert entry["status"] == "failed"
    assert entry["run_class"] == "timeline"
    assert entry["error_summary"]["message"] == "boom"
    assert client.get("/diagnosis", params={"include_private": "true"}).json()["count"] == 0


def test_hidden_diagnosis_is_404(tmp_path):
    client, _, _ = build_client(tmp_path)
    all_diagnoses = client.get(
        "/diagnosis", params={"include_private": "true"}
    ).json()["diagnoses"]
    private_entry = next(item for item in all_diagnoses if item["visibility"] == "private")
    assert client.get(f"/diagnosis/{private_entry['diag_id']}").status_code == 404
    assert (
        client.get(
            f"/diagnosis/{private_entry['diag_id']}",
            params={"include_private": "true"},
        ).status_code
        == 200
    )


def test_candidate_listing_and_visibility(tmp_path):
    client, _, _ = build_client(tmp_path)
    public_payload = client.get("/candidates").json()
    assert public_payload["count"] == 1
    entry = public_payload["candidates"][0]
    assert entry["visibility"] == "public"
    assert entry["gate_status"] == "approved"
    assert entry["gate_decided_by"] == "负责人"

    all_payload = client.get(
        "/candidates", params={"include_private": "true"}
    ).json()
    assert all_payload["count"] == 2
    private_entry = next(item for item in all_payload["candidates"] if item["visibility"] == "private")
    assert private_entry["gate_status"] == "rejected"
    assert private_entry["gate_reason"] == "private review rejected"
    assert client.get(f"/candidates/{private_entry['candidate_id']}").status_code == 404
    assert (
        client.get(
            f"/candidates/{private_entry['candidate_id']}",
            params={"include_private": "true"},
        ).status_code
        == 200
    )
    assert client.get("/candidates/" + "0" * 64).status_code == 404


def test_build_listing_and_visibility(tmp_path):
    client, _, _ = build_client(tmp_path)
    public_payload = client.get("/builds").json()
    assert public_payload["count"] == 1
    entry = public_payload["builds"][0]
    assert entry["status"] == "built"
    assert entry["visibility"] == "public"
    assert entry["candidate_gate_status"] == "approved"
    assert client.get(f"/builds/{entry['build_artifact_id']}").status_code == 200

    all_payload = client.get("/builds", params={"include_private": "true"}).json()
    assert all_payload["count"] == 2
    private_entry = next(item for item in all_payload["builds"] if item["visibility"] == "private")
    assert private_entry["candidate_gate_status"] == "rejected"
    assert client.get(f"/builds/{private_entry['build_artifact_id']}").status_code == 404
    assert client.get("/builds/" + "0" * 64).status_code == 404


def test_build_log_is_read_only_and_filters_visibility(tmp_path):
    client, _, _ = build_client(tmp_path)
    public_build = client.get("/builds").json()["builds"][0]
    private_build = next(
        item
        for item in client.get("/builds", params={"include_private": "true"}).json()[
            "builds"
        ]
        if item["visibility"] == "private"
    )
    public_dir = tmp_path / "builds" / public_build["build_artifact_id"]
    private_dir = tmp_path / "builds" / private_build["build_artifact_id"]
    public_dir.mkdir(parents=True)
    private_dir.mkdir(parents=True)
    (public_dir / "build.log").write_text("public build log\n", encoding="utf-8")
    (private_dir / "build.log").write_text("private build log\n", encoding="utf-8")

    public_response = client.get(f"/builds/{public_build['build_artifact_id']}/log")
    assert public_response.status_code == 200
    public_payload = public_response.json()
    assert public_payload["available"] is True
    assert public_payload["content"] == "public build log\n"
    assert public_payload["visibility"] == "public"
    assert public_payload["truncated"] is False

    private_url = f"/builds/{private_build['build_artifact_id']}/log"
    assert client.get(private_url).status_code == 404
    private_response = client.get(private_url, params={"include_private": "true"})
    assert private_response.status_code == 200
    assert private_response.json()["content"] == "private build log\n"
    assert private_response.json()["visibility"] == "private"

    (public_dir / "build.log").unlink()
    missing = client.get(f"/builds/{public_build['build_artifact_id']}/log")
    assert missing.status_code == 200
    assert missing.json()["available"] is False
    assert missing.json()["content"] is None
    assert missing.json()["reason"] == "build.log not recorded"

    assert client.get("/builds/" + "0" * 64 + "/log").status_code == 404


def test_charts_dtype_query_and_run_lineage_summary(tmp_path):
    client, public, _private = build_client(tmp_path)
    charts = client.get(
        "/charts", params={"include_private": "true", "dtype": "fp16"}
    ).json()
    pareto = charts["charts"][0]
    assert pareto["data"]["dtype"] == "fp16"
    assert pareto["data"]["dtype_scope"]["available"] == ["fp32"]
    assert pareto["data"]["points"] == []
    fetched = client.get(
        f"/charts/{pareto['chart_id']}",
        params={"include_private": "true", "dtype": "fp16"},
    )
    assert fetched.status_code == 200
    assert fetched.json()["chart_id"] == pareto["chart_id"]

    runs = client.get("/runs", params={"include_private": "true"}).json()
    timing = next(run for run in runs["runs"] if run["run_class"] == "timing")
    for key in (
        "source_commit",
        "build_artifact_id",
        "env_fingerprint_id",
        "code_version",
    ):
        assert key in timing
    assert timing["impl_id"] == public["impl_id"]
