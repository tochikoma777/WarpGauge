import json

from fastapi.testclient import TestClient

from warp_gauge.api import create_app
from warp_gauge.records import RecordStore, new_record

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


def build_client(tmp_path):
    store = RecordStore(tmp_path)
    public = make_record(visibility="public", impl_id="a" * 64)
    private = make_record(visibility="private", impl_id="b" * 64)
    store.append(public)
    store.append(private)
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
    return TestClient(create_app(tmp_path)), public, private


def test_runs_are_filtered_by_visibility(tmp_path):
    client, public, private = build_client(tmp_path)
    visible = client.get("/runs").json()
    assert visible["count"] == 1
    assert visible["runs"][0]["run_id"] == public["run_id"]

    everything = client.get("/runs", params={"include_private": "true"}).json()
    assert everything["count"] == 2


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


def test_manifest_visibility_filter(tmp_path):
    client, _, _ = build_client(tmp_path)
    assert client.get("/manifests").json()["count"] == 1
    assert client.get("/manifests", params={"include_private": "true"}).json()["count"] == 2
