"""RunRecord @1, ArtifactRef and an append-only record store."""

from __future__ import annotations

import json
import re
import secrets
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any, Iterable

from .canonical import canonical_json, sha256_hex
from .errors import ContractError

SCHEMA_VERSION = "run_record@1"
RUN_CLASSES = {"timing", "timeline", "profiling"}
STATUSES = {"succeeded", "failed", "interrupted", "skipped"}
_HASH_RE = re.compile(r"^[0-9a-f]{64}$")
_FIELDS = {
    "schema_version",
    "run_id",
    "record_hash",
    "impl_id",
    "run_class",
    "protocol_id",
    "shape_matrix_id",
    "input_trace_hash",
    "env_fingerprint_id",
    "code_version",
    "config_hash",
    "seed",
    "adapter_version",
    "status",
    "started_at",
    "finished_at",
    "raw_artifacts",
    "samples",
    "error_summary",
    "lineage",
    "extensions",
}
_TRACE_EXCLUDED = {"run_id", "record_hash", "started_at", "finished_at"}
_ARTIFACT_FIELDS = {"artifact_id", "relative_path", "size_bytes", "media_type"}


def _fail(field: str, message: str, code: str = "validation_error") -> None:
    raise ContractError(code=code, field=field, message=message)


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _require_hash(value: Any, field: str, *, nullable: bool = False) -> str | None:
    if value is None and nullable:
        return None
    if not isinstance(value, str) or not _HASH_RE.fullmatch(value):
        _fail(field, "expected 64 lowercase hex characters")
    return value


def _require_string(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        _fail(field, "expected non-empty string")
    return value


def uuid7() -> str:
    """Generate a UUIDv7 string (48-bit unix-ms timestamp + random tail)."""
    millis = int(time.time() * 1000) & ((1 << 48) - 1)
    rand_a = secrets.randbits(12)
    rand_b = secrets.randbits(62)
    value = (millis << 80) | (0x7 << 76) | (rand_a << 64) | (0b10 << 62) | rand_b
    return str(uuid.UUID(int=value))


def now_rfc3339() -> str:
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def _validate_artifact_ref(value: Any, field: str) -> dict[str, Any]:
    ref = value
    if not isinstance(ref, dict):
        _fail(field, "expected object")
    if set(ref) != _ARTIFACT_FIELDS:
        _fail(field, f"expected exactly {sorted(_ARTIFACT_FIELDS)}")
    _require_hash(ref["artifact_id"], f"{field}.artifact_id")
    relative = ref["relative_path"]
    if not isinstance(relative, str) or not relative:
        _fail(f"{field}.relative_path", "expected non-empty string")
    path = PurePosixPath(relative)
    if path.is_absolute() or ".." in path.parts:
        _fail(f"{field}.relative_path", "must stay inside the artifact root")
    if not _is_int(ref["size_bytes"]) or ref["size_bytes"] < 0:
        _fail(f"{field}.size_bytes", "expected non-negative integer")
    _require_string(ref["media_type"], f"{field}.media_type")
    return ref


def validate_samples(samples: Any, run_class: str) -> list[dict[str, Any]]:
    if not isinstance(samples, list):
        _fail("samples", "expected array")
    result: list[dict[str, Any]] = []
    for index, sample in enumerate(samples):
        if not isinstance(sample, dict):
            _fail(f"samples[{index}]", "expected object")
        iteration = sample.get("iteration")
        if not _is_int(iteration) or iteration < 0:
            _fail(f"samples[{index}].iteration", "expected non-negative integer")
        if run_class == "timing":
            elapsed = sample.get("elapsed_ms")
            if (
                not isinstance(elapsed, (int, float))
                or isinstance(elapsed, bool)
                or elapsed != elapsed
                or elapsed in (float("inf"), float("-inf"))
                or elapsed < 0
            ):
                _fail(f"samples[{index}].elapsed_ms", "expected finite non-negative number")
        result.append(dict(sample))
    return result


def record_payload(record: dict[str, Any]) -> dict[str, Any]:
    """The identity payload: all top-level fields except tracing fields."""
    return {key: value for key, value in record.items() if key not in _TRACE_EXCLUDED}


def compute_record_hash(record: dict[str, Any]) -> str:
    return sha256_hex(canonical_json(record_payload(record)))


def validate_run_record(record: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(record, dict):
        _fail("record", "expected object")
    unknown = set(record) - _FIELDS
    if unknown:
        _fail("record", f"unknown field(s): {sorted(unknown)}")
    missing = [field for field in _FIELDS if field not in record]
    if missing:
        _fail("record", f"missing field(s): {missing}")

    if record["schema_version"] != SCHEMA_VERSION:
        _fail("schema_version", f"expected {SCHEMA_VERSION!r}")
    run_id = record["run_id"]
    if not isinstance(run_id, str):
        _fail("run_id", "expected UUIDv7 string")
    try:
        parsed = uuid.UUID(run_id)
    except ValueError:
        _fail("run_id", "expected UUIDv7 string")
    if parsed.version != 7:
        _fail("run_id", "expected UUIDv7 string")
    _require_hash(record["record_hash"], "record_hash")
    for field in (
        "impl_id",
        "protocol_id",
        "shape_matrix_id",
        "input_trace_hash",
        "env_fingerprint_id",
        "config_hash",
    ):
        _require_hash(record[field], field)
    if record["run_class"] not in RUN_CLASSES:
        _fail("run_class", f"expected one of {sorted(RUN_CLASSES)}")
    _require_string(record["code_version"], "code_version")
    if not _is_int(record["seed"]) or record["seed"] < 0:
        _fail("seed", "expected non-negative integer")
    _require_string(record["adapter_version"], "adapter_version")
    if record["status"] not in STATUSES:
        _fail("status", f"expected one of {sorted(STATUSES)}")
    _require_string(record["started_at"], "started_at")
    if record["finished_at"] is not None:
        _require_string(record["finished_at"], "finished_at")

    artifacts = record["raw_artifacts"]
    if not isinstance(artifacts, list):
        _fail("raw_artifacts", "expected array")
    for index, ref in enumerate(artifacts):
        _validate_artifact_ref(ref, f"raw_artifacts[{index}]")

    samples = validate_samples(record["samples"], record["run_class"])

    error = record["error_summary"]
    if record["status"] == "succeeded":
        if error is not None:
            _fail("error_summary", "succeeded records must have null error_summary")
        if not artifacts or not samples:
            _fail("samples", "succeeded records require artifacts and samples")
    else:
        if not isinstance(error, dict):
            _fail("error_summary", "non-succeeded records require an error summary")
        if set(error) != {"stage", "code", "message"}:
            _fail("error_summary", "expected {stage, code, message}")
        _require_string(error["stage"], "error_summary.stage")
        _require_string(error["code"], "error_summary.code")
        _require_string(error["message"], "error_summary.message")

    lineage = record["lineage"]
    if not isinstance(lineage, dict):
        _fail("lineage", "expected object")
    for key in (
        "source_commit",
        "build_artifact_id",
        "reference_id",
        "correctness_report_id",
        "parent_record_hashes",
    ):
        if key not in lineage:
            _fail("lineage", f"missing field: {key}")
    if not isinstance(lineage["parent_record_hashes"], list):
        _fail("lineage.parent_record_hashes", "expected array")
    parents = lineage["parent_record_hashes"]
    if len(parents) != len(set(parents)):
        _fail("lineage.parent_record_hashes", "elements must be unique")
    if parents != sorted(parents):
        _fail("lineage.parent_record_hashes", "must be sorted")
    for index, parent in enumerate(parents):
        _require_hash(parent, f"lineage.parent_record_hashes[{index}]")

    if record["run_class"] == "timing" and record["status"] == "succeeded":
        if not lineage.get("correctness_report_id"):
            _fail("lineage.correctness_report_id", "timing runs require a passed report")

    extensions = record["extensions"]
    if not isinstance(extensions, dict):
        _fail("extensions", "expected object")

    computed = compute_record_hash(record)
    if record["record_hash"] != computed:
        _fail("record_hash", "does not match canonical payload", code="hash_mismatch")
    return record


def new_record(
    *,
    impl_id: str,
    run_class: str,
    protocol_id: str,
    shape_matrix_id: str,
    input_trace_hash: str,
    env_fingerprint_id: str,
    code_version: str,
    config_hash: str,
    seed: int,
    adapter_version: str,
    status: str,
    raw_artifacts: list[dict[str, Any]],
    samples: list[dict[str, Any]],
    error_summary: dict[str, Any] | None,
    lineage: dict[str, Any],
    extensions: dict[str, Any] | None = None,
    run_id: str | None = None,
    started_at: str | None = None,
    finished_at: str | None = None,
) -> dict[str, Any]:
    record: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "run_id": run_id or uuid7(),
        "record_hash": "0" * 64,
        "impl_id": impl_id,
        "run_class": run_class,
        "protocol_id": protocol_id,
        "shape_matrix_id": shape_matrix_id,
        "input_trace_hash": input_trace_hash,
        "env_fingerprint_id": env_fingerprint_id,
        "code_version": code_version,
        "config_hash": config_hash,
        "seed": seed,
        "adapter_version": adapter_version,
        "status": status,
        "started_at": started_at or now_rfc3339(),
        "finished_at": finished_at,
        "raw_artifacts": raw_artifacts,
        "samples": samples,
        "error_summary": error_summary,
        "lineage": lineage,
        "extensions": extensions or {},
    }
    record["record_hash"] = compute_record_hash(record)
    return record


class RecordStore:
    """Append-only JSONL store.

    Records are immutable: the store only appends new lines and treats a
    duplicate ``record_hash`` as a no-op. Reusing a ``run_id`` with different
    content is an ``id_conflict``.
    """

    def __init__(self, root: Path | str) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / "records.jsonl"

    def _load(self) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        records: list[dict[str, Any]] = []
        with self.path.open("r", encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if line:
                    records.append(json.loads(line))
        return records

    def all(self) -> list[dict[str, Any]]:
        return self._load()

    def get(self, run_id: str) -> dict[str, Any] | None:
        for record in self._load():
            if record["run_id"] == run_id:
                return record
        return None

    def append(self, record: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        validate_run_record(record)
        record_hash = record["record_hash"]
        for existing in self._load():
            if existing["record_hash"] == record_hash:
                return existing, False
            if existing["run_id"] == record["run_id"]:
                raise ContractError(
                    code="id_conflict",
                    field="run_id",
                    message="same run_id already exists with a different record_hash",
                )
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(canonical_json(record))
            handle.write("\n")
        return record, True

    def __iter__(self) -> Iterable[dict[str, Any]]:
        return iter(self._load())


class ArtifactStore:
    """Content-addressed artifact files under a root directory."""

    def __init__(self, root: Path | str) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def resolve(self, relative_path: str) -> Path:
        path = PurePosixPath(relative_path)
        if path.is_absolute() or ".." in path.parts:
            raise ContractError(
                code="validation_error",
                field="relative_path",
                message="must stay inside the artifact root",
            )
        return self.root.joinpath(*path.parts)

    def put_bytes(
        self, relative_path: str, data: bytes, media_type: str
    ) -> dict[str, Any]:
        destination = self.resolve(relative_path)
        destination.parent.mkdir(parents=True, exist_ok=True)
        digest = sha256_hex(data)
        if destination.exists():
            existing = destination.read_bytes()
            if sha256_hex(existing) != digest:
                raise ContractError(
                    code="id_conflict",
                    field="relative_path",
                    message="artifact path already holds different content",
                )
        else:
            destination.write_bytes(data)
        return {
            "artifact_id": digest,
            "relative_path": str(PurePosixPath(relative_path)),
            "size_bytes": len(data),
            "media_type": media_type,
        }

    def verify(self, ref: dict[str, Any]) -> None:
        path = self.resolve(ref["relative_path"])
        if not path.exists():
            raise ContractError("artifact_missing", "relative_path", "file not found")
        data = path.read_bytes()
        if len(data) != ref["size_bytes"]:
            raise ContractError("hash_mismatch", "size_bytes", "size changed")
        if sha256_hex(data) != ref["artifact_id"]:
            raise ContractError("hash_mismatch", "artifact_id", "content changed")
