"""Immutable, content-addressed source revisions.

A revision is created only from an explicit user save of a browser-local
source draft. It captures the complete baseline source tree with the edited
files applied, stores the tree immutably under ``revisions/<revision_id>/``
and appends one metadata record to ``revisions.jsonl``.

Saving the same content repeatedly is idempotent: ``revision_id`` is the
content identifier of the revision identity payload (baseline + parent +
content tree hash), and an existing revision is never overwritten. Original
source files in ``src/``, ``examples/`` or ``web/`` are never modified.
"""

from __future__ import annotations

import gzip
import io
import json
import difflib
import tarfile
from pathlib import Path, PurePosixPath
from typing import Any

from .canonical import canonical_json, content_id, sha256_hex
from .errors import ContractError
from .records import now_rfc3339
from .sources import (
    SourceNotFound,
    SourcePathError,
    _safe_relative,
    resolve_source,
)

REVISION_SCHEMA = "source_revision@1"
MAX_REVISION_FILES = 200
MAX_REVISION_FILE_BYTES = 512 * 1024
MAX_REVISION_TOTAL_BYTES = 4 * 1024 * 1024
VISIBILITIES = {"public", "private", "closed"}
_EDITABLE_SUFFIXES = {".cu", ".cuh", ".cpp", ".cc", ".cxx", ".h", ".hpp"}


def _fail(field: str, message: str, code: str = "validation_error") -> None:
    raise ContractError(code=code, field=field, message=message)


class RevisionStore:
    filename = "revisions.jsonl"

    def __init__(self, root: Path | str) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / self.filename
        self.revisions_root = self.root / "revisions"

    # -- persistence -----------------------------------------------------
    def all(self) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        items: list[dict[str, Any]] = []
        for line in self.path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line:
                items.append(json.loads(line))
        return items

    def get(self, revision_id: str) -> dict[str, Any] | None:
        for item in self.all():
            if item["revision_id"] == revision_id:
                return item
        return None

    def _append(self, record: dict[str, Any]) -> bool:
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(canonical_json(record))
            handle.write("\n")
        return True

    def snapshot_dir(self, revision_id: str) -> Path:
        return self.revisions_root / revision_id / "source"

    # -- baseline helpers ------------------------------------------------
    def _manifest_item(self, impl_id: str) -> dict[str, Any]:
        manifests_path = self.root / "manifests.jsonl"
        if not manifests_path.exists():
            _fail("impl_id", "no registered manifests in this data directory", "not_found")
        for line in manifests_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            item = json.loads(line)
            if item.get("impl_id") == impl_id:
                return item
        _fail("impl_id", f"unknown implementation: {impl_id}", "not_found")

    def _baseline_files(self, root: Path, item: dict[str, Any]) -> dict[str, bytes]:
        resolved = resolve_source(root, item)
        if not resolved.available or resolved.reader is None:
            reason = resolved.reason or "源码不可用"
            _fail("impl_id", f"baseline source is not available: {reason}")
        if resolved.source_kind != "local_cuda":
            _fail(
                "impl_id",
                "only local CUDA source snapshots can be edited into revisions",
            )
        files: dict[str, bytes] = {}
        for entry in resolved.files:
            path = entry["path"]
            try:
                raw = resolved.reader(path)
            except (SourceNotFound, SourcePathError, OverflowError) as exc:
                _fail("impl_id", f"cannot read baseline source {path}: {exc}")
            if len(raw) > MAX_REVISION_FILE_BYTES:
                _fail("impl_id", f"baseline source file exceeds limit: {path}")
            files[path] = raw
        if not files:
            _fail("impl_id", "baseline source has no files")
        if len(files) > MAX_REVISION_FILES:
            _fail("impl_id", "baseline source exceeds file limit")
        return files

    @staticmethod
    def _tree_hash(files: dict[str, bytes]) -> str:
        entries = [
            {
                "path": path,
                "sha256": sha256_hex(files[path]),
                "size_bytes": len(files[path]),
            }
            for path in sorted(files)
        ]
        return sha256_hex(canonical_json(entries))

    @staticmethod
    def _content_hash(files: dict[str, bytes]) -> str:
        buffer = io.BytesIO()
        # Fixed gzip mtime makes content_hash deterministic across processes/runs.
        with gzip.GzipFile(fileobj=buffer, mode="wb", compresslevel=9, mtime=0) as gz:
            with tarfile.open(fileobj=gz, mode="w") as archive:
                for path in sorted(files):
                    info = tarfile.TarInfo(name=path)
                    info.size = len(files[path])
                    info.mtime = 0
                    info.uid = 0
                    info.gid = 0
                    info.uname = ""
                    info.gname = ""
                    archive.addfile(info, io.BytesIO(files[path]))
        return sha256_hex(buffer.getvalue())

    # -- create ----------------------------------------------------------
    def create(self, payload: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        if not isinstance(payload, dict):
            _fail("revision", "expected object")
        impl_id = payload.get("impl_id")
        if not isinstance(impl_id, str) or not impl_id:
            _fail("impl_id", "expected non-empty string")
        created_by = payload.get("created_by")
        if not isinstance(created_by, str) or not created_by.strip():
            _fail("created_by", "expected non-empty string")
        source = payload.get("source", "browser_draft")
        if not isinstance(source, str) or not source.strip():
            _fail("source", "expected non-empty string")
        edits = payload.get("files", {})
        if not isinstance(edits, dict):
            _fail("files", "expected object mapping path to text content")
        parent_revision_id = payload.get("parent_revision_id")
        if parent_revision_id is not None:
            if not isinstance(parent_revision_id, str) or not parent_revision_id:
                _fail("parent_revision_id", "expected non-empty string or null")
            if self.get(parent_revision_id) is None:
                _fail("parent_revision_id", "parent revision not found", "not_found")

        item = self._manifest_item(impl_id)
        manifest = item.get("manifest", {})
        if not isinstance(manifest, dict):
            _fail("impl_id", "manifest payload is invalid")
        component = manifest.get("component")
        baseline_files = self._baseline_files(self.root, item)
        baseline_tree_hash = self._tree_hash(baseline_files)
        baseline_manifest_ext = manifest.get("extensions", {})
        if not isinstance(baseline_manifest_ext, dict):
            baseline_manifest_ext = {}
        local_cuda = baseline_manifest_ext.get("local_cuda")
        if not isinstance(local_cuda, dict):
            _fail("impl_id", "baseline manifest is not a local CUDA source implementation")

        visibility = payload.get("visibility")
        baseline_visibility = manifest.get("visibility", "public")
        if visibility is None:
            visibility = "private"
        if visibility not in VISIBILITIES:
            _fail("visibility", "expected public / private / closed")
        if baseline_visibility in {"private", "closed"} and visibility == "public":
            _fail("visibility", "cannot widen a private/closed baseline to public")

        if component is not None and payload.get("component") not in (None, component):
            _fail("component", "component does not match the baseline manifest")

        editable_paths = {
            path
            for path in baseline_files
            if PurePosixPath(path).suffix.lower() in _EDITABLE_SUFFIXES
        }
        merged = dict(baseline_files)
        changes: list[dict[str, Any]] = []
        for raw_path, content in edits.items():
            try:
                safe_path = _safe_relative(raw_path)
            except SourcePathError as exc:
                _fail("files", f"invalid source path: {raw_path} ({exc})")
            if safe_path not in baseline_files:
                _fail("files", f"unknown baseline source file: {safe_path}")
            if safe_path not in editable_paths:
                _fail("files", f"source file is not editable: {safe_path}")
            if not isinstance(content, str):
                _fail("files", f"content for {safe_path} must be text")
            if "\x00" in content:
                _fail("files", f"content for {safe_path} contains NUL bytes")
            encoded = content.encode("utf-8")
            if len(encoded) > MAX_REVISION_FILE_BYTES:
                _fail("files", f"content for {safe_path} exceeds size limit")
            if encoded == baseline_files[safe_path]:
                continue
            merged[safe_path] = encoded
            changes.append(
                {
                    "path": safe_path,
                    "change": "modified",
                    "baseline_sha256": sha256_hex(baseline_files[safe_path]),
                    "new_sha256": sha256_hex(encoded),
                }
            )
        if len(merged) > MAX_REVISION_FILES:
            _fail("files", "revision exceeds file limit")
        total_bytes = sum(len(data) for data in merged.values())
        if total_bytes > MAX_REVISION_TOTAL_BYTES:
            _fail("files", "revision exceeds total size limit")

        source_tree_hash = self._tree_hash(merged)
        content_hash = self._content_hash(merged)
        identity = {
            "schema_version": REVISION_SCHEMA,
            "baseline_impl_id": impl_id,
            "baseline_source_tree_hash": baseline_tree_hash,
            "parent_revision_id": parent_revision_id,
            "source_tree_hash": source_tree_hash,
            "content_hash": content_hash,
        }
        revision_id = content_id(identity)
        existing = self.get(revision_id)
        if existing is not None:
            if existing.get("content_hash") != content_hash:
                _fail("revision_id", "revision id conflict", "id_conflict")
            return existing, False

        created_at = now_rfc3339()
        files_meta = [
            {
                "path": path,
                "sha256": sha256_hex(merged[path]),
                "size_bytes": len(merged[path]),
                "editable": path in editable_paths,
            }
            for path in sorted(merged)
        ]
        record = {
            "schema_version": REVISION_SCHEMA,
            "revision_id": revision_id,
            "content_hash": content_hash,
            "source_tree_hash": source_tree_hash,
            "impl_id": impl_id,
            "baseline_impl_id": impl_id,
            "component": component,
            "name": manifest.get("name"),
            "language": manifest.get("language"),
            "adapter_version": manifest.get("adapter_version"),
            "visibility": visibility,
            "baseline_visibility": baseline_visibility,
            "baseline_source_tree_hash": baseline_tree_hash,
            "parent_revision_id": parent_revision_id,
            "created_at": created_at,
            "created_by": created_by,
            "source": source,
            "change_count": len(changes),
            "changes": changes,
            "files": files_meta,
            "immutable": True,
        }
        # Write the immutable snapshot first; append metadata only on success.
        target = self.snapshot_dir(revision_id)
        if target.exists():
            # Verify an orphaned snapshot matches before reusing it.
            for entry in files_meta:
                path = target / PurePosixPath(entry["path"])
                if not path.is_file() or sha256_hex(path.read_bytes()) != entry["sha256"]:
                    _fail(
                        "revision_id",
                        "existing snapshot does not match revision content",
                        "id_conflict",
                    )
        else:
            target.mkdir(parents=True, exist_ok=True)
            for path in sorted(merged):
                destination = target / PurePosixPath(path)
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(merged[path])
            (self.revisions_root / revision_id / "revision.json").write_text(
                canonical_json(record), encoding="utf-8"
            )
        self._append(record)
        return record, True

    # -- views -----------------------------------------------------------
    @staticmethod
    def visible(record: dict[str, Any], include_private: bool) -> bool:
        return include_private or record.get("visibility", "private") not in {
            "private",
            "closed",
        }

    def list_entries(
        self,
        *,
        component: str | None = None,
        include_private: bool = False,
    ) -> list[dict[str, Any]]:
        items = [
            record
            for record in self.all()
            if self.visible(record, include_private)
            and (component is None or record.get("component") == component)
        ]
        items.sort(key=lambda item: (item.get("created_at", ""), item["revision_id"]))
        return [self.entry(record) for record in items]

    def entry(self, record: dict[str, Any], *, detail: bool = False) -> dict[str, Any]:
        payload = {key: value for key, value in record.items() if key != "files"}
        payload["file_count"] = len(record.get("files", []))
        if detail:
            payload["files"] = record.get("files", [])
            payload["diff"] = self.diff(record)
        return payload

    def diff(self, record: dict[str, Any]) -> list[dict[str, Any]]:
        revision_id = record["revision_id"]
        snapshot = self.snapshot_dir(revision_id)
        baseline_item = self._manifest_item(record["baseline_impl_id"])
        resolved = resolve_source(self.root, baseline_item)
        results: list[dict[str, Any]] = []
        for change in record.get("changes", []):
            path = change["path"]
            new_path = snapshot / PurePosixPath(path)
            new_text = (
                new_path.read_text(encoding="utf-8", errors="replace")
                if new_path.is_file()
                else ""
            )
            old_text = ""
            if resolved.reader is not None:
                try:
                    old_text = resolved.reader(path).decode("utf-8", errors="replace")
                except (SourceNotFound, SourcePathError, OverflowError):
                    old_text = ""
            unified = "".join(
                difflib.unified_diff(
                    old_text.splitlines(keepends=True),
                    new_text.splitlines(keepends=True),
                    fromfile=f"baseline/{path}",
                    tofile=f"revision/{path}",
                    n=3,
                )
            )
            results.append(
                {
                    **change,
                    "baseline_sha256": change.get("baseline_sha256"),
                    "new_sha256": change.get("new_sha256"),
                    "unified_diff": unified,
                }
            )
        return results

    def read_snapshot_files(self, revision_id: str) -> dict[str, bytes]:
        record = self.get(revision_id)
        if record is None:
            _fail("revision_id", "revision not found", "not_found")
        snapshot = self.snapshot_dir(revision_id)
        files: dict[str, bytes] = {}
        for entry in record.get("files", []):
            path = snapshot / PurePosixPath(entry["path"])
            if not path.is_file():
                _fail("revision_id", f"revision snapshot missing file: {entry['path']}")
            files[entry["path"]] = path.read_bytes()
        return files

    def baseline_manifest(self, revision_id: str) -> dict[str, Any]:
        record = self.get(revision_id)
        if record is None:
            _fail("revision_id", "revision not found", "not_found")
        item = self._manifest_item(record["baseline_impl_id"])
        manifest = item.get("manifest")
        return manifest if isinstance(manifest, dict) else {}

    def baseline_build_candidate(self, revision_id: str) -> dict[str, Any] | None:
        record = self.get(revision_id)
        if record is None:
            return None
        manifest = self.baseline_manifest(revision_id)
        build_id = manifest.get("build_artifact_id")
        if not isinstance(build_id, str) or not build_id:
            return None
        report_path = (
            self.root / "builds" / build_id / "build_report.json"
        )
        if not report_path.is_file():
            return None
        try:
            report = json.loads(report_path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            return None
        candidate = report.get("candidate")
        return candidate if isinstance(candidate, dict) else None

    def candidate_payload(
        self,
        revision_id: str,
        *,
        source_dir: Path | None = None,
        gate_status: str = "pending",
        adapter_version: str | None = None,
        source_url: str | None = None,
        fixed_commit: str | None = None,
    ) -> dict[str, Any]:
        """Build a CandidateCard payload that compiles this revision's snapshot."""
        record = self.get(revision_id)
        if record is None:
            _fail("revision_id", "revision not found", "not_found")
        manifest = self.baseline_manifest(revision_id)
        base = self.baseline_build_candidate(revision_id)
        snapshot = Path(source_dir) if source_dir is not None else self.snapshot_dir(
            revision_id
        )
        files = record.get("files", [])
        compile_files = [
            entry["path"]
            for entry in files
            if PurePosixPath(entry["path"]).suffix.lower() in _EDITABLE_SUFFIXES
        ]
        if base is not None:
            payload = json.loads(json.dumps(base))
        else:
            license_obj = manifest.get("license") or {}
            payload = {
                "source_url": f"local://revision/{revision_id}",
                "source_type": "local",
                "fixed_commit": fixed_commit or f"revision-{revision_id[:12]}",
                "license": license_obj.get("spdx_id") or "Apache-2.0",
                "retrieved_at": record["created_at"],
                "hardware": "local",
                "dtype": (manifest.get("dtype_support") or ["fp32"])[0],
                "claimed_metrics": [],
                "gate_status": gate_status,
                "visibility": record.get("visibility", "private"),
                "extensions": {},
            }
        local_cuda = dict(
            (manifest.get("extensions") or {}).get("local_cuda") or {}
        )
        if adapter_version is None and isinstance(
            base, dict
        ) and isinstance(base.get("extensions"), dict):
            base_cuda = base["extensions"].get("local_cuda")
            if isinstance(base_cuda, dict):
                local_cuda = {**local_cuda, **base_cuda}
        local_cuda.update(
            {
                "mode": "source",
                "component": manifest.get("component"),
                "call_style": manifest.get("component"),
                "entry_function": local_cuda.get("entry_function")
                or manifest.get("name"),
                "source_dir": str(snapshot.resolve()),
                "source_files": compile_files,
                "dtype_support": manifest.get("dtype_support") or ["fp32"],
                "shape_constraints": manifest.get("shape_constraints") or {},
            }
        )
        # Keep explicit optional keys only when present in the baseline spec.
        for key in (
            "binding_mode",
            "module_name",
            "compile_defines",
            "nvcc_flags",
            "include_dirs",
            "target_arch",
            "timeout_seconds",
            "cuda_home",
            "manifest_name",
            "license_text_ref",
        ):
            if key in local_cuda and local_cuda[key] in (None, [], {}):
                local_cuda.pop(key)
        if "module_name" not in local_cuda and local_cuda.get("binding_mode") == "module":
            local_cuda.pop("binding_mode", None)
        extensions = payload.get("extensions")
        if not isinstance(extensions, dict):
            extensions = {}
        extensions = dict(extensions)
        extensions["local_cuda"] = local_cuda
        extensions["revision_id"] = revision_id
        extensions["revision_content_hash"] = record["content_hash"]
        extensions["adapter_version"] = adapter_version or manifest.get(
            "adapter_version"
        )
        parent = record.get("parent_revision_id")
        if isinstance(parent, str) and parent:
            extensions["parent_revision_id"] = parent
        payload["extensions"] = extensions
        payload.pop("candidate_id", None)
        payload["source_url"] = source_url or f"local://revision/{revision_id}"
        payload["source_type"] = "local"
        payload["fixed_commit"] = fixed_commit or f"revision-{revision_id[:12]}"
        payload["gate_status"] = gate_status
        payload["visibility"] = record.get("visibility", "private")
        if "license" not in payload:
            license_obj = manifest.get("license") or {}
            payload["license"] = license_obj.get("spdx_id") or "Apache-2.0"
        if "retrieved_at" not in payload:
            payload["retrieved_at"] = record["created_at"]
        if "hardware" not in payload:
            payload["hardware"] = "local"
        if "dtype" not in payload:
            payload["dtype"] = (manifest.get("dtype_support") or ["fp32"])[0]
        if "claimed_metrics" not in payload:
            payload["claimed_metrics"] = []
        return payload
