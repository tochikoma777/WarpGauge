"""Read-only source access for registered implementations.

Sources are located from registered manifests only:

* built-in adapters are read from the fixed package adapter files;
* local CUDA source builds are read from the immutable build snapshot;
* external GitHub builds are read from their build snapshot tarball.

No endpoint in this module writes files, contacts the network, or follows
symbolic links. Every path is validated as a safe relative POSIX path and
must be part of the resolved file list before any bytes are returned.
"""

from __future__ import annotations

import hashlib
import re
import tarfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any, Callable

PACKAGE_ROOT = Path(__file__).resolve().parent
MAX_SOURCE_FILES = 200
MAX_SOURCE_FILE_BYTES = 512 * 1024
MAX_SOURCE_CONTENT_CHARS = 512 * 1024

_LOCAL_CUDA_SUFFIXES = {".cu", ".cuh", ".cpp", ".cc", ".cxx", ".h", ".hpp"}
_SOURCE_TEXT_SUFFIXES = _LOCAL_CUDA_SUFFIXES | {
    ".py",
    ".pyi",
    ".txt",
    ".md",
    ".json",
    ".yaml",
    ".yml",
    ".toml",
    ".cfg",
    ".ini",
    ".rst",
    ".sh",
    ".c",
    ".triton",
}
_BUILD_ID_RE = re.compile(r"^[0-9a-f]{64}$")

# Built-in adapter source files are part of the checked-in package; keep the
# mapping explicit so arbitrary repository files can never be requested.
ADAPTER_SOURCE_FILES: dict[str, list[str]] = {
    "sdpa_math_wrapper@1": ["adapters/__init__.py"],
    "triton_attention_fwd@1": ["adapters/triton_attention.py"],
    "triton_gemm@1": ["adapters/triton_gemm.py"],
    "cublas_torch_mm@1": ["adapters/cublas_gemm.py"],
    "triton_silu@1": ["adapters/triton_silu.py"],
    "triton_rmsnorm@1": ["adapters/triton_rmsnorm.py"],
    "triton_rope@1": ["adapters/triton_rope.py"],
    "triton_fused_gemm@1": ["adapters/triton_fused_gemm.py"],
    "triton_sampling@1": ["adapters/triton_sampling.py"],
    "triton_sampling_v2@1": ["adapters/triton_sampling_v2.py"],
    "triton_kv_cache@1": ["adapters/triton_kv_cache.py"],
    "triton_quant_gemm@1": ["adapters/triton_quant_gemm.py"],
    "triton_moe@1": ["adapters/triton_moe.py"],
}


class SourcePathError(ValueError):
    """Raised when a requested source path is not a safe relative path."""


class SourceNotFound(LookupError):
    """Raised when a requested source file is not in the resolved file list."""


@dataclass
class ResolvedSource:
    impl_id: str
    manifest: dict[str, Any]
    source_kind: str
    available: bool
    reason: str | None
    files: list[dict[str, Any]] = field(default_factory=list)
    truncated: bool = False
    reader: Callable[[str], bytes] | None = None

    def entry(self) -> dict[str, Any]:
        manifest = self.manifest
        extensions = manifest.get("extensions", {})
        if not isinstance(extensions, dict):
            extensions = {}
        return {
            "impl_id": self.impl_id,
            "name": manifest.get("name"),
            "component": manifest.get("component"),
            "language": manifest.get("language"),
            "adapter_version": manifest.get("adapter_version"),
            "visibility": manifest.get("visibility", "public"),
            "source_kind": self.source_kind,
            "available": self.available,
            "reason": self.reason,
            "editable": any(bool(item.get("editable")) for item in self.files),
            "files": self.files,
            "truncated": self.truncated,
        }


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _safe_relative(path: Any) -> str:
    if (
        not isinstance(path, str)
        or not path
        or "\x00" in path
        or "\\" in path
        or path.startswith("/")
    ):
        raise SourcePathError("invalid source path")
    parts = path.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        raise SourcePathError("invalid source path")
    return "/".join(parts)


def _language_for(path: str, fallback: str | None) -> str:
    suffix = PurePosixPath(path).suffix.lower()
    if suffix == ".py":
        return "python"
    if suffix in {".cu", ".cuh", ".cpp", ".cc", ".cxx", ".h", ".hpp", ".c"}:
        return "cuda_cpp"
    return fallback or "unknown"


def _manifest_extensions(manifest: dict[str, Any]) -> dict[str, Any]:
    extensions = manifest.get("extensions", {})
    return extensions if isinstance(extensions, dict) else {}


def _safe_build_snapshot(
    root: Path, build_artifact_id: Any
) -> tuple[Path | None, str]:
    if not isinstance(build_artifact_id, str) or not _BUILD_ID_RE.fullmatch(
        build_artifact_id
    ):
        return None, "构建产物标识无效，无法定位源码快照"
    builds_root = (root / "builds").resolve()
    snapshot = (builds_root / build_artifact_id / "source.tar.gz").resolve()
    if builds_root not in snapshot.parents:
        return None, "源码快照路径超出数据目录"
    if not snapshot.is_file():
        return None, "构建源码快照未记录（source.tar.gz 缺失）"
    return snapshot, ""


def _tar_members(
    snapshot: Path,
) -> tuple[list[tuple[str, int, tarfile.TarInfo]] | None, str]:
    try:
        handle = tarfile.open(snapshot, "r:gz")
    except (tarfile.TarError, OSError):
        return None, "构建源码快照无法解析"
    items: list[tuple[str, int, tarfile.TarInfo]] = []
    try:
        with handle:
            for member in handle.getmembers():
                if member.isdir():
                    continue
                name = member.name
                try:
                    safe = _safe_relative(name)
                except SourcePathError:
                    continue
                if not member.isfile() or member.issym() or member.islnk():
                    continue
                items.append((safe, int(member.size), member))
    except (tarfile.TarError, OSError):
        return None, "构建源码快照无法完整读取"
    return items, ""


def _read_tar_member(
    snapshot: Path, path: str, max_bytes: int = MAX_SOURCE_FILE_BYTES
) -> bytes:
    try:
        with tarfile.open(snapshot, "r:gz") as handle:
            try:
                member = handle.getmember(path)
            except KeyError:
                raise SourceNotFound(path) from None
            if member.issym() or member.islnk() or not member.isfile():
                raise SourcePathError("invalid source path")
            if member.size > max_bytes:
                raise OverflowError("source file exceeds size limit")
            stream = handle.extractfile(member)
            if stream is None:
                raise SourceNotFound(path)
            data = stream.read(max_bytes + 1)
            if len(data) > max_bytes:
                raise OverflowError("source file exceeds size limit")
            return data
    except (tarfile.TarError, OSError):
        raise SourceNotFound(path) from None


def _builtin_source(impl_id: str, manifest: dict[str, Any]) -> ResolvedSource:
    adapter_version = manifest.get("adapter_version")
    rel_paths = ADAPTER_SOURCE_FILES.get(str(adapter_version), [])
    files: list[dict[str, Any]] = []
    root = PACKAGE_ROOT.resolve()
    for rel in rel_paths:
        try:
            safe = _safe_relative(rel)
        except SourcePathError:
            continue
        target = (root / safe).resolve()
        if root not in target.parents or not target.is_file():
            continue
        raw = target.read_bytes()
        files.append(
            {
                "path": safe,
                "size_bytes": len(raw),
                "language": _language_for(safe, manifest.get("language")),
                "editable": False,
                "sha256": _sha256(raw),
            }
        )
    if not files:
        return ResolvedSource(
            impl_id=impl_id,
            manifest=manifest,
            source_kind="builtin",
            available=False,
            reason="内置 adapter 源码文件未找到",
        )

    def reader(path: str) -> bytes:
        if path not in {item["path"] for item in files}:
            raise SourceNotFound(path)
        target = (root / path).resolve()
        if root not in target.parents:
            raise SourcePathError("invalid source path")
        return target.read_bytes()

    return ResolvedSource(
        impl_id=impl_id,
        manifest=manifest,
        source_kind="builtin",
        available=True,
        reason=None,
        files=files,
        reader=reader,
    )


def _local_cuda_source(
    root: Path, impl_id: str, manifest: dict[str, Any], local_cuda: dict[str, Any]
) -> ResolvedSource:
    mode = local_cuda.get("mode")
    if mode != "source":
        return ResolvedSource(
            impl_id=impl_id,
            manifest=manifest,
            source_kind="local_cuda",
            available=False,
            reason="本地 CUDA binary 模式仅登记预编译 .so，未保留源码快照",
        )
    snapshot, error = _safe_build_snapshot(root, manifest.get("build_artifact_id"))
    if snapshot is None:
        return ResolvedSource(
            impl_id=impl_id,
            manifest=manifest,
            source_kind="local_cuda",
            available=False,
            reason=error,
        )
    members, error = _tar_members(snapshot)
    if members is None:
        return ResolvedSource(
            impl_id=impl_id,
            manifest=manifest,
            source_kind="local_cuda",
            available=False,
            reason=error,
        )
    files: list[dict[str, Any]] = []
    for path, size, _member in sorted(members, key=lambda item: item[0]):
        if len(files) >= MAX_SOURCE_FILES:
            return ResolvedSource(
                impl_id=impl_id,
                manifest=manifest,
                source_kind="local_cuda",
                available=False,
                reason=f"源码文件数超过读取上限（{MAX_SOURCE_FILES}）",
            )
        if size > MAX_SOURCE_FILE_BYTES:
            # Keep metadata visible but never return oversized content.
            sha = None
        else:
            try:
                sha = _sha256(_read_tar_member(snapshot, path))
            except (SourceNotFound, OverflowError):
                sha = None
        files.append(
            {
                "path": path,
                "size_bytes": size,
                "language": _language_for(path, manifest.get("language")),
                "editable": PurePosixPath(path).suffix.lower() in _LOCAL_CUDA_SUFFIXES,
                "sha256": sha,
            }
        )
    if not files:
        return ResolvedSource(
            impl_id=impl_id,
            manifest=manifest,
            source_kind="local_cuda",
            available=False,
            reason="本地 CUDA 构建快照中没有源码文件",
        )
    allowed = {item["path"] for item in files}

    def reader(path: str) -> bytes:
        if path not in allowed:
            raise SourceNotFound(path)
        return _read_tar_member(snapshot, path)

    return ResolvedSource(
        impl_id=impl_id,
        manifest=manifest,
        source_kind="local_cuda",
        available=True,
        reason=None,
        files=files,
        reader=reader,
    )


def _external_source(
    root: Path, impl_id: str, manifest: dict[str, Any], external: dict[str, Any]
) -> ResolvedSource:
    snapshot, error = _safe_build_snapshot(root, manifest.get("build_artifact_id"))
    if snapshot is None:
        return ResolvedSource(
            impl_id=impl_id,
            manifest=manifest,
            source_kind="external",
            available=False,
            reason=error,
        )
    members, error = _tar_members(snapshot)
    if members is None:
        return ResolvedSource(
            impl_id=impl_id,
            manifest=manifest,
            source_kind="external",
            available=False,
            reason=error,
        )
    priorities: dict[str, int] = {}
    for index, key in enumerate(
        [external.get("entry_path"), external.get("license_text_ref")]
    ):
        if isinstance(key, str) and key:
            priorities.setdefault(key, index)
    snapshot_paths = external.get("snapshot_paths")
    if isinstance(snapshot_paths, list):
        for key in snapshot_paths:
            if isinstance(key, str) and key:
                priorities.setdefault(key, 2)
    candidates: list[tuple[int, str, int]] = []
    for path, size, _member in members:
        priority = priorities.get(path)
        if priority is None:
            suffix = PurePosixPath(path).suffix.lower()
            if suffix not in _SOURCE_TEXT_SUFFIXES:
                continue
            priority = 10
        candidates.append((priority, path, size))
    candidates.sort(key=lambda item: (item[0], item[1]))
    truncated = len(candidates) > MAX_SOURCE_FILES
    candidate_paths = {path for _priority, path, _size in candidates[:MAX_SOURCE_FILES]}
    entry_path = external.get("entry_path")
    if isinstance(entry_path, str) and entry_path not in candidate_paths:
        candidate_paths.add(entry_path)
    files: list[dict[str, Any]] = []
    for _priority, path, size in candidates[:MAX_SOURCE_FILES]:
        files.append(
            {
                "path": path,
                "size_bytes": size,
                "language": _language_for(path, manifest.get("language")),
                "editable": False,
                "sha256": None,
            }
        )
    if isinstance(entry_path, str) and entry_path in candidate_paths and not any(
        item["path"] == entry_path for item in files
    ):
        size = next(
            (item[2] for item in members if item[0] == entry_path), 0
        )
        files.insert(
            0,
            {
                "path": entry_path,
                "size_bytes": size,
                "language": _language_for(entry_path, manifest.get("language")),
                "editable": False,
                "sha256": None,
            },
        )
    if not files:
        return ResolvedSource(
            impl_id=impl_id,
            manifest=manifest,
            source_kind="external",
            available=False,
            reason="外部构建源码快照中没有可读取的源码文件",
        )
    allowed = {item["path"] for item in files}

    def reader(path: str) -> bytes:
        if path not in allowed:
            raise SourceNotFound(path)
        return _read_tar_member(snapshot, path)

    return ResolvedSource(
        impl_id=impl_id,
        manifest=manifest,
        source_kind="external",
        available=True,
        reason=None,
        files=files,
        truncated=truncated,
        reader=reader,
    )


def resolve_source(root: Path, item: dict[str, Any]) -> ResolvedSource:
    """Resolve the read-only source view of one registered manifest item."""
    impl_id = str(item.get("impl_id", ""))
    manifest = item.get("manifest", {})
    if not isinstance(manifest, dict):
        manifest = {}
    extensions = _manifest_extensions(manifest)
    local_cuda = extensions.get("local_cuda")
    if isinstance(local_cuda, dict):
        return _local_cuda_source(root, impl_id, manifest, local_cuda)
    external = extensions.get("external")
    if isinstance(external, dict):
        return _external_source(root, impl_id, manifest, external)
    return _builtin_source(impl_id, manifest)


def list_sources(
    root: Path,
    manifests: list[dict[str, Any]],
    *,
    component: str | None,
    include_private: bool,
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for item in manifests:
        manifest = item.get("manifest", {})
        if not isinstance(manifest, dict):
            continue
        if manifest.get("visibility") in {"private", "closed"} and not include_private:
            continue
        if component is not None and manifest.get("component") != component:
            continue
        items.append(resolve_source(root, item).entry())
    items.sort(key=lambda entry: (str(entry.get("name") or ""), entry["impl_id"]))
    return items


def read_source_file(
    root: Path,
    item: dict[str, Any],
    path: str,
) -> dict[str, Any]:
    resolved = resolve_source(root, item)
    safe_path = _safe_relative(path)
    base = {
        "impl_id": resolved.impl_id,
        "path": safe_path,
        "language": _language_for(safe_path, resolved.manifest.get("language")),
        "editable": False,
        "available": False,
        "reason": resolved.reason,
        "content": None,
        "sha256": None,
        "size_bytes": 0,
        "truncated": False,
        "visibility": resolved.manifest.get("visibility", "public"),
    }
    if not resolved.available or resolved.reader is None:
        return base
    file_entry = next(
        (entry for entry in resolved.files if entry["path"] == safe_path), None
    )
    if file_entry is None:
        raise SourceNotFound(path)
    base["editable"] = bool(file_entry.get("editable"))
    base["size_bytes"] = int(file_entry.get("size_bytes", 0))
    if base["size_bytes"] > MAX_SOURCE_FILE_BYTES:
        base["reason"] = f"源码文件超过大小上限（{MAX_SOURCE_FILE_BYTES} 字节）"
        return base
    try:
        raw = resolved.reader(safe_path)
    except OverflowError:
        base["reason"] = f"源码文件超过大小上限（{MAX_SOURCE_FILE_BYTES} 字节）"
        return base
    except SourcePathError:
        raise
    except SourceNotFound:
        base["reason"] = "源码文件在快照中不可读取"
        return base
    base["size_bytes"] = len(raw)
    if len(raw) > MAX_SOURCE_FILE_BYTES:
        base["reason"] = f"源码文件超过大小上限（{MAX_SOURCE_FILE_BYTES} 字节）"
        return base
    if b"\x00" in raw:
        base["reason"] = "源码文件为二进制内容，拒绝读取"
        return base
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        base["reason"] = "源码文件不是有效的 UTF-8 文本"
        return base
    if len(text) > MAX_SOURCE_CONTENT_CHARS:
        base["reason"] = f"源码文件超过字符上限（{MAX_SOURCE_CONTENT_CHARS} 字符）"
        return base
    base.update(
        {
            "available": True,
            "reason": None,
            "content": text,
            "sha256": _sha256(raw),
            "truncated": False,
        }
    )
    return base
