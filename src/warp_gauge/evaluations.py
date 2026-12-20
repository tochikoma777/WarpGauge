"""Formal evaluation and human labeling for source revisions.

Formal evaluation is explicitly triggered by a human for one immutable
revision. It creates a candidate card for that revision, records an explicit
human ``approved`` GateDecision using the caller-provided ``approved_by``
(never auto-approves without an identified human), runs the existing isolated
controlled build, correctness gate and fixed timing protocol, and links the
resulting append-only RunRecord back to the revision.

Evaluation state is stored as append-only events
(``evaluation_events.jsonl``): ``pending`` -> ``running`` -> ``succeeded`` /
``failed``. Retrying a revision appends a new evaluation (new run record);
old records are never overwritten.

Human labels are append-only records in ``labels.jsonl``; the latest label is
derived for display and old labels remain in the audit trail.
"""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import uuid
from pathlib import Path
from typing import Any

from .canonical import content_id
from .errors import ContractError
from .previews import validate_recipe
from .records import RecordStore, now_rfc3339
from .retrieval import RetrievalStore, build_candidate
from .revisions import RevisionStore

EVALUATION_SCHEMA = "source_evaluation@1"
EVALUATION_EVENT_SCHEMA = "source_evaluation_event@1"
EVALUATION_STATUSES = {"pending", "running", "succeeded", "failed"}
LABEL_SCHEMA = "human_label@1"
LABEL_VALUES = {
    "positive_optimization",
    "negative_optimization",
    "no_optimization",
    "abandoned",
    "pending",
}
LABEL_DISPLAY = {
    "positive_optimization": "正优化",
    "negative_optimization": "负优化",
    "no_optimization": "无优化",
    "abandoned": "放弃",
    "pending": "待定",
}


def _fail(field: str, message: str, code: str = "validation_error") -> None:
    raise ContractError(code=code, field=field, message=message)


class EvaluationStore:
    filename = "evaluation_events.jsonl"

    def __init__(self, root: Path | str) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / self.filename

    def events(self) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        items: list[dict[str, Any]] = []
        for line in self.path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line:
                items.append(json.loads(line))
        return items

    def emit(self, evaluation_id: str, status: str, **fields: Any) -> dict[str, Any]:
        if status not in EVALUATION_STATUSES:
            _fail("status", "expected pending / running / succeeded / failed")
        event = {
            "schema_version": EVALUATION_EVENT_SCHEMA,
            "event_id": uuid.uuid4().hex,
            "evaluation_id": evaluation_id,
            "status": status,
            "at": now_rfc3339(),
            **fields,
        }
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(event, ensure_ascii=False, sort_keys=True))
            handle.write("\n")
        return event

    def _derived(self) -> dict[str, dict[str, Any]]:
        grouped: dict[str, dict[str, Any]] = {}
        for event in self.events():
            evaluation_id = event["evaluation_id"]
            entry = grouped.get(evaluation_id)
            if entry is None:
                entry = {
                    "schema_version": EVALUATION_SCHEMA,
                    "evaluation_id": evaluation_id,
                    "created_at": event.get("at"),
                    "history": [],
                }
                grouped[evaluation_id] = entry
            history_item = {
                "status": event.get("status"),
                "at": event.get("at"),
            }
            if event.get("reason"):
                history_item["reason"] = event["reason"]
            entry["history"].append(history_item)
            for key, value in event.items():
                if key in {
                    "schema_version",
                    "event_id",
                    "evaluation_id",
                    "at",
                }:
                    continue
                entry[key] = value
            entry["status"] = event.get("status")
            entry["updated_at"] = event.get("at")
        return grouped

    def get(self, evaluation_id: str) -> dict[str, Any] | None:
        return self._derived().get(evaluation_id)

    def all(self) -> list[dict[str, Any]]:
        items = list(self._derived().values())
        items.sort(key=lambda item: (item.get("created_at", ""), item["evaluation_id"]))
        return items

    @staticmethod
    def visible(entry: dict[str, Any], include_private: bool) -> bool:
        return include_private or entry.get("visibility", "private") not in {
            "private",
            "closed",
        }


class LabelStore:
    filename = "labels.jsonl"

    def __init__(self, root: Path | str) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / self.filename

    def all(self) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        items: list[dict[str, Any]] = []
        for line in self.path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line:
                items.append(json.loads(line))
        return items

    def for_evaluation(self, evaluation_id: str) -> list[dict[str, Any]]:
        return [
            item
            for item in self.all()
            if item.get("evaluation_id") == evaluation_id
        ]

    def latest(self, evaluation_id: str) -> dict[str, Any] | None:
        items = self.for_evaluation(evaluation_id)
        return items[-1] if items else None

    def append(self, record: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        for existing in self.all():
            if existing.get("label_id") == record["label_id"]:
                return existing, False
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, ensure_ascii=False, sort_keys=True))
            handle.write("\n")
        return record, True


def _label_preview(store: LabelStore, evaluation_id: str) -> dict[str, Any]:
    latest = store.latest(evaluation_id)
    labels = store.for_evaluation(evaluation_id)
    return {
        "label": latest,
        "latest_label": latest,
        "label_display": (
            LABEL_DISPLAY.get(latest["label"], latest["label"]) if latest else "待标注"
        ),
        "label_status": "labeled" if latest else "pending",
        "labels": labels,
    }


def _entry(
    store: EvaluationStore,
    labels: LabelStore,
    evaluation_id: str,
    *,
    detail: bool = False,
) -> dict[str, Any] | None:
    entry = store.get(evaluation_id)
    if entry is None:
        return None
    payload = dict(entry)
    payload.update(_label_preview(labels, evaluation_id))
    if not detail:
        payload.pop("labels", None)
    return payload


def list_evaluations(
    root: Path | str,
    *,
    revision_id: str | None = None,
    include_private: bool = False,
) -> list[dict[str, Any]]:
    store = EvaluationStore(root)
    labels = LabelStore(root)
    items: list[dict[str, Any]] = []
    for entry in store.all():
        if not store.visible(entry, include_private):
            continue
        if revision_id is not None and entry.get("revision_id") != revision_id:
            continue
        item = _entry(store, labels, entry["evaluation_id"])
        if item is not None:
            items.append(item)
    return items


def get_evaluation(
    root: Path | str, evaluation_id: str, *, include_private: bool = False
) -> dict[str, Any] | None:
    store = EvaluationStore(root)
    entry = store.get(evaluation_id)
    if entry is None or not store.visible(entry, include_private):
        return None
    return _entry(store, LabelStore(root), evaluation_id, detail=True)


def create_label(
    root: Path | str,
    evaluation_id: str,
    *,
    label: Any,
    labeler: Any,
    reason: Any,
    include_private: bool = False,
) -> tuple[dict[str, Any], bool]:
    store = EvaluationStore(root)
    entry = store.get(evaluation_id)
    if entry is None or not store.visible(entry, include_private):
        _fail("evaluation_id", "evaluation not found", "not_found")
    if label not in LABEL_VALUES:
        _fail("label", f"expected one of {sorted(LABEL_VALUES)}")
    if not isinstance(labeler, str) or not labeler.strip():
        _fail("labeler", "expected non-empty string")
    if not isinstance(reason, str) or not reason.strip():
        _fail("reason", "expected non-empty string")
    if entry.get("status") != "succeeded":
        _fail(
            "evaluation_id",
            "only succeeded formal evaluations can be labeled",
            "invalid_state",
        )
    created_at = now_rfc3339()
    payload = {
        "schema_version": LABEL_SCHEMA,
        "evaluation_id": evaluation_id,
        "revision_id": entry.get("revision_id"),
        "run_id": entry.get("run_id"),
        "record_hash": entry.get("record_hash"),
        "label": label,
        "label_display": LABEL_DISPLAY[label],
        "labeler": labeler,
        "reason": reason,
        "created_at": created_at,
        "visibility": entry.get("visibility", "private"),
    }
    payload["label_id"] = content_id(payload)
    return LabelStore(root).append(payload)


def _run_build_artifact(
    root: Path, build_artifact_id: str, recipe: dict[str, Any]
) -> dict[str, Any]:
    """Reuse the existing CLI gate + timing path against the formal store."""
    from . import cli

    before_hashes = {record["record_hash"] for record in RecordStore(root).all()}
    temp_dir = Path(tempfile.mkdtemp(prefix="wg-evaluation-recipe-"))
    try:
        recipe_path = temp_dir / "recipe.json"
        recipe_path.write_text(json.dumps(recipe, ensure_ascii=False), encoding="utf-8")
        stdout = io.StringIO()
        stderr = io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = cli.main(
                [
                    "run",
                    "--recipe",
                    str(recipe_path),
                    "--data",
                    str(root),
                    "--build-artifact",
                    build_artifact_id,
                ]
            )
    finally:
        import shutil

        shutil.rmtree(temp_dir, ignore_errors=True)
    output_text = stdout.getvalue().strip()
    error_text = stderr.getvalue().strip()
    if code != 0:
        return {
            "ok": False,
            "stage": "gate",
            "reason": error_text or f"correctness gate failed (exit {code})",
            "stdout": output_text,
            "stderr": error_text,
        }
    try:
        output = json.loads(output_text)
        run_entry = output["runs"][0]
    except (json.JSONDecodeError, KeyError, IndexError, TypeError):
        return {
            "ok": False,
            "stage": "timing",
            "reason": "timing command output could not be parsed",
            "stdout": output_text,
            "stderr": error_text,
        }
    new_records = [
        record
        for record in RecordStore(root).all()
        if record["record_hash"] not in before_hashes
        and record.get("run_class") == "timing"
        and record.get("lineage", {}).get("build_artifact_id") == build_artifact_id
    ]
    record = new_records[-1] if new_records else None
    if record is None:
        return {
            "ok": False,
            "stage": "timing",
            "reason": "timing run did not produce a formal RunRecord",
            "stdout": output_text,
            "stderr": error_text,
        }
    return {
        "ok": True,
        "run_id": record["run_id"],
        "record_hash": record["record_hash"],
        "impl_id": record["impl_id"],
        "gate_status": "passed",
        "metrics": {
            "median_ms": run_entry.get("median_ms"),
            "p95_ms": run_entry.get("p95_ms"),
            "sample_count": run_entry.get("sample_count"),
            "round_count": run_entry.get("round_count"),
        },
        "stdout": output_text,
        "stderr": error_text,
    }


def evaluate_revision(
    root: Path | str,
    revision_id: str,
    recipe: Any,
    *,
    approved_by: Any,
    requested_by: Any = None,
    reason: Any = None,
) -> dict[str, Any]:
    """Explicitly run a formal evaluation for one saved immutable revision."""
    root_path = Path(root)
    revisions = RevisionStore(root_path)
    revision = revisions.get(revision_id)
    if revision is None:
        _fail("revision_id", "revision not found", "not_found")
    if not isinstance(approved_by, str) or not approved_by.strip():
        _fail(
            "approved_by",
            "explicit human approval is required for formal evaluation",
        )
    actor = requested_by if isinstance(requested_by, str) and requested_by.strip() else approved_by
    if reason is not None and (not isinstance(reason, str) or not reason.strip()):
        _fail("reason", "expected non-empty string or null")
    normalized_recipe = validate_recipe(str(revision.get("component")), recipe)
    store = EvaluationStore(root_path)
    labels = LabelStore(root_path)
    evaluation_id = uuid.uuid4().hex
    common = {
        "revision_id": revision_id,
        "impl_id": revision.get("impl_id"),
        "baseline_impl_id": revision.get("baseline_impl_id"),
        "revision_content_hash": revision.get("content_hash"),
        "revision_source_tree_hash": revision.get("source_tree_hash"),
        "parent_revision_id": revision.get("parent_revision_id"),
        "component": revision.get("component"),
        "visibility": revision.get("visibility", "private"),
        "recipe": normalized_recipe,
        "approved_by": approved_by,
        "requested_by": actor,
        "approval_note": reason,
    }
    store.emit(evaluation_id, "pending", **common)
    store.emit(evaluation_id, "running", **common)
    try:
        payload = revisions.candidate_payload(revision_id)
        retrieval = RetrievalStore(root_path)
        card, _ = retrieval.submit(payload)
        decision, _ = retrieval.decide(
            card["candidate_id"],
            decision="approved",
            reason=None,
            decided_by=approved_by,
        )
        build = build_candidate(root_path, card["candidate_id"])
        build_fields = {
            "candidate_id": card["candidate_id"],
            "gate_decision_id": decision["decision_id"],
            "build_artifact_id": build.get("build_artifact_id"),
            "build_status": build.get("status"),
        }
        if build.get("status") != "built":
            failure_reason = str(build.get("reason") or "隔离构建失败")
            store.emit(
                evaluation_id,
                "failed",
                **common,
                **build_fields,
                stage="build",
                gate_status=None,
                reason=failure_reason,
                metrics=None,
                run_id=None,
                record_hash=None,
            )
            return _entry(store, labels, evaluation_id, detail=True)  # type: ignore[return-value]
        run_result = _run_build_artifact(
            root_path, build["build_artifact_id"], normalized_recipe
        )
        if not run_result.get("ok"):
            store.emit(
                evaluation_id,
                "failed",
                **common,
                **build_fields,
                stage=run_result.get("stage", "gate"),
                gate_status=None,
                reason=run_result.get("reason") or "正式评测失败",
                metrics=None,
                run_id=None,
                record_hash=None,
            )
            return _entry(store, labels, evaluation_id, detail=True)  # type: ignore[return-value]
        store.emit(
            evaluation_id,
            "succeeded",
            **common,
            **build_fields,
            stage="completed",
            gate_status=run_result.get("gate_status"),
            reason=None,
            metrics=run_result.get("metrics"),
            run_id=run_result.get("run_id"),
            record_hash=run_result.get("record_hash"),
            result_impl_id=run_result.get("impl_id"),
            lineage={
                "revision_id": revision_id,
                "parent_revision_id": revision.get("parent_revision_id"),
                "baseline_impl_id": revision.get("baseline_impl_id"),
                "content_hash": revision.get("content_hash"),
                "source_tree_hash": revision.get("source_tree_hash"),
                "build_artifact_id": build.get("build_artifact_id"),
                "run_id": run_result.get("run_id"),
                "record_hash": run_result.get("record_hash"),
            },
        )
    except ContractError as exc:
        store.emit(
            evaluation_id,
            "failed",
            **common,
            stage="contract",
            gate_status=None,
            reason=f"{exc.field}: {exc.message}",
            metrics=None,
            run_id=None,
            record_hash=None,
        )
    except Exception as exc:  # pragma: no cover - defensive boundary
        store.emit(
            evaluation_id,
            "failed",
            **common,
            stage="error",
            gate_status=None,
            reason=f"{type(exc).__name__}: {exc}",
            metrics=None,
            run_id=None,
            record_hash=None,
        )
    return _entry(store, labels, evaluation_id, detail=True)  # type: ignore[return-value]
