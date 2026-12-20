"""Local CUDA operator接入: controlled source build and prebuilt binary registration.

Source candidates point at a local directory of CUDA/C++ sources plus a fixed
entry declaration. The build uses an isolated CUDA toolchain (nvcc >= 12.8)
and a generated pybind11 wrapper compiled with fixed flags; no external
``setup.py`` or shell script is executed. Binary candidates register a
precompiled Python extension ``.so`` with hash, ELF/PyInit and smoke checks.

All new metadata lives in ``extensions.local_cuda`` so the core @1 contracts
stay intact. Build artifacts remain isolated and must pass the human gate and
the correctness gate before timing.
"""

from __future__ import annotations

import concurrent.futures
import gzip
import importlib.util
import io
import os
import re
import shlex
import shutil
import subprocess
import sys
import sysconfig
import tarfile
import tempfile
from pathlib import Path, PurePosixPath
from typing import Any

from .canonical import canonical_json, content_id, sha256_hex
from .errors import ContractError
from .manifest import implementation_id, normalize_manifest
from .records import ArtifactStore

LOCAL_CUDA_ADAPTER_VERSION = "local_cuda@1"
LOCAL_CUDA_COMPONENTS = {"attention", "gemm", "activation"}
CALL_STYLES = {"attention", "gemm", "activation"}
ALLOWED_SOURCE_SUFFIXES = {".cu", ".cuh", ".cpp", ".cc", ".cxx", ".h", ".hpp"}
COMPILE_SUFFIXES = {".cu", ".cpp", ".cc", ".cxx"}
ALLOWED_NVCC_FLAGS = {
    "-O3",
    "-U__CUDA_NO_HALF_OPERATORS__",
    "-U__CUDA_NO_HALF_CONVERSIONS__",
    "-U__CUDA_NO_HALF2_OPERATORS__",
    "-U__CUDA_NO_BFLOAT16_CONVERSIONS__",
    "--expt-extended-lambda",
    "--use_fast_math",
}
MAX_SOURCE_FILES = 4096
MAX_SOURCE_BYTES = 128 * 1024 * 1024
MAX_BINARY_BYTES = 512 * 1024 * 1024
DEFAULT_TIMEOUT_SECONDS = 300
DEFAULT_TARGET_ARCH = "sm_120"

_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
_SHA256_REF_RE = re.compile(r"^sha256:[0-9a-f]{64}$")
_HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
_PYINIT_RE = re.compile(rb"PyInit_([A-Za-z_][A-Za-z0-9_]*)\x00")
_CUDA_RELEASE_RE = re.compile(r"release\s+(\d+)\.(\d+)(?:\.(\d+))?")


def _safe_relative(value: Any, field: str) -> tuple[PurePosixPath | None, str]:
    if not isinstance(value, str) or not value:
        return None, f"{field} must be a non-empty relative path"
    if "\x00" in value or "\\" in value or value.startswith("/"):
        return None, f"{field} must be a safe relative POSIX path"
    parts = value.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        return None, f"{field} must be a safe relative path without empty, '.' or '..' components"
    return PurePosixPath(*parts), ""


def is_local_cuda_candidate(candidate: dict[str, Any]) -> bool:
    extensions = candidate.get("extensions", {})
    return (
        isinstance(extensions, dict)
        and (
            "local_cuda" in extensions
            or extensions.get("adapter_version") == LOCAL_CUDA_ADAPTER_VERSION
        )
    )


def local_cuda_spec(candidate: dict[str, Any]) -> tuple[dict[str, Any] | None, str]:
    extensions = candidate.get("extensions", {})
    raw = extensions.get("local_cuda") if isinstance(extensions, dict) else None
    if not isinstance(raw, dict):
        return None, "local_cuda candidate requires extensions.local_cuda object"
    mode = raw.get("mode", "source")
    if mode not in {"source", "binary"}:
        return None, "extensions.local_cuda.mode must be source or binary"
    component = raw.get("component")
    if component not in LOCAL_CUDA_COMPONENTS:
        return (
            None,
            "extensions.local_cuda.component must be attention, gemm or activation",
        )
    call_style = raw.get("call_style", component)
    if call_style not in CALL_STYLES or call_style != component:
        return None, "extensions.local_cuda.call_style must match component"
    entry_function = raw.get("entry_function")
    if not isinstance(entry_function, str) or not _IDENTIFIER_RE.fullmatch(entry_function):
        return None, "extensions.local_cuda.entry_function must be a C/Python identifier"
    dtype_support = raw.get("dtype_support")
    if (
        not isinstance(dtype_support, list)
        or not dtype_support
        or len(set(dtype_support)) != len(dtype_support)
        or any(item not in {"fp32", "fp16", "bf16"} for item in dtype_support)
    ):
        return (
            None,
            "extensions.local_cuda.dtype_support must be a non-empty subset of fp32/fp16/bf16",
        )
    shape_constraints = raw.get("shape_constraints")
    if not isinstance(shape_constraints, dict):
        return None, "extensions.local_cuda.shape_constraints must be an object"
    manifest_name = raw.get("manifest_name")
    if manifest_name is not None and (
        not isinstance(manifest_name, str) or not manifest_name.strip()
    ):
        return None, "extensions.local_cuda.manifest_name must be a non-empty string"
    license_text_ref = raw.get("license_text_ref")
    if license_text_ref is not None:
        parsed, error = _safe_relative(
            license_text_ref, "extensions.local_cuda.license_text_ref"
        )
        if parsed is None:
            return None, error
    target_arch = raw.get("target_arch", DEFAULT_TARGET_ARCH)
    if not isinstance(target_arch, str) or not re.fullmatch(r"sm_\d+", target_arch):
        return None, "extensions.local_cuda.target_arch must look like sm_120"
    timeout_seconds = raw.get("timeout_seconds", DEFAULT_TIMEOUT_SECONDS)
    if (
        not isinstance(timeout_seconds, int)
        or isinstance(timeout_seconds, bool)
        or timeout_seconds <= 0
        or timeout_seconds > 7200
    ):
        return None, "extensions.local_cuda.timeout_seconds must be 1..7200"
    cuda_home = raw.get("cuda_home")
    if cuda_home is not None and (not isinstance(cuda_home, str) or not cuda_home):
        return None, "extensions.local_cuda.cuda_home must be a non-empty string"
    license_id = str(candidate.get("license", ""))
    if license_id.lower() == "unknown" and license_text_ref is None:
        return None, "unknown license requires extensions.local_cuda.license_text_ref"

    spec: dict[str, Any] = {
        "mode": mode,
        "component": component,
        "call_style": call_style,
        "entry_function": entry_function,
        "dtype_support": dtype_support,
        "shape_constraints": shape_constraints,
        "manifest_name": manifest_name,
        "license_text_ref": license_text_ref,
        "target_arch": target_arch,
        "timeout_seconds": timeout_seconds,
        "cuda_home": cuda_home,
        "module_name": raw.get("module_name"),
    }
    if spec["module_name"] is not None and (
        not isinstance(spec["module_name"], str)
        or not _IDENTIFIER_RE.fullmatch(spec["module_name"])
    ):
        return None, "extensions.local_cuda.module_name must be an identifier"
    if mode == "source":
        binding_mode = raw.get("binding_mode", "generated")
        if binding_mode not in {"generated", "module"}:
            return None, "extensions.local_cuda.binding_mode must be generated or module"
        if binding_mode == "module" and spec["module_name"] is None:
            return None, "binding_mode=module requires extensions.local_cuda.module_name"
        include_dirs = raw.get("include_dirs", [])
        if not isinstance(include_dirs, list):
            return None, "extensions.local_cuda.include_dirs must be an array"
        normalized_include_dirs: list[str] = []
        seen_dirs: set[str] = set()
        for index, item in enumerate(include_dirs):
            parsed, error = _safe_relative(
                item, f"extensions.local_cuda.include_dirs[{index}]"
            )
            if parsed is None:
                return None, error
            key = parsed.as_posix()
            if key not in seen_dirs:
                seen_dirs.add(key)
                normalized_include_dirs.append(key)
        if len(normalized_include_dirs) > 64:
            return None, "extensions.local_cuda.include_dirs exceeds directory limit"
        compile_defines = raw.get("compile_defines", [])
        if not isinstance(compile_defines, list):
            return None, "extensions.local_cuda.compile_defines must be an array"
        for index, item in enumerate(compile_defines):
            if not isinstance(item, str) or not re.fullmatch(
                r"[A-Za-z_][A-Za-z0-9_]*(?:=[A-Za-z0-9_.+-]+)?", item
            ):
                return (
                    None,
                    f"extensions.local_cuda.compile_defines[{index}] must be NAME or NAME=value",
                )
        if len(compile_defines) > 64:
            return None, "extensions.local_cuda.compile_defines exceeds limit"
        nvcc_flags = raw.get("nvcc_flags", [])
        if not isinstance(nvcc_flags, list):
            return None, "extensions.local_cuda.nvcc_flags must be an array"
        for index, item in enumerate(nvcc_flags):
            if not isinstance(item, str) or item not in ALLOWED_NVCC_FLAGS:
                return (
                    None,
                    f"extensions.local_cuda.nvcc_flags[{index}] is not in the fixed allowlist",
                )
        if len(nvcc_flags) > 16:
            return None, "extensions.local_cuda.nvcc_flags exceeds limit"
        source_dir = raw.get("source_dir")
        if not isinstance(source_dir, str) or not source_dir.strip():
            return None, "source mode requires extensions.local_cuda.source_dir"
        source_files = raw.get("source_files")
        if source_files is not None:
            if not isinstance(source_files, list) or not source_files:
                return None, "extensions.local_cuda.source_files must be a non-empty array"
            if len(source_files) > MAX_SOURCE_FILES:
                return None, "extensions.local_cuda.source_files exceeds file limit"
            seen: set[str] = set()
            for index, item in enumerate(source_files):
                parsed, error = _safe_relative(
                    item, f"extensions.local_cuda.source_files[{index}]"
                )
                if parsed is None:
                    return None, error
                if parsed.suffix.lower() not in ALLOWED_SOURCE_SUFFIXES:
                    return None, f"unsupported source suffix: {item}"
                key = parsed.as_posix()
                if key in seen:
                    return None, f"duplicate source file: {item}"
                seen.add(key)
        spec["binding_mode"] = binding_mode
        spec["source_dir"] = source_dir
        spec["source_files"] = source_files
        spec["include_dirs"] = normalized_include_dirs
        spec["compile_defines"] = compile_defines
        spec["nvcc_flags"] = nvcc_flags
    else:
        binary_path = raw.get("binary_path")
        if not isinstance(binary_path, str) or not binary_path.strip() or "\x00" in binary_path:
            return None, "binary mode requires extensions.local_cuda.binary_path"
        if not binary_path.endswith(".so"):
            return None, "extensions.local_cuda.binary_path must end with .so"
        expected = raw.get("binary_sha256")
        if expected is not None:
            if not isinstance(expected, str):
                return None, "extensions.local_cuda.binary_sha256 must be a sha256 string"
            if not (_SHA256_REF_RE.fullmatch(expected) or _HEX64_RE.fullmatch(expected)):
                return (
                    None,
                    "extensions.local_cuda.binary_sha256 must be sha256:<64 hex> or 64 hex",
                )
        spec["binary_path"] = binary_path
        spec["expected_binary_sha256"] = expected
    return spec, ""


# ---------------------------------------------------------------------------
# Source collection / snapshot


def _collect_source_files(spec: dict[str, Any]) -> tuple[dict[str, Any] | None, str]:
    root_input = Path(spec["source_dir"])
    if not root_input.is_absolute():
        root_input = Path.cwd() / root_input
    if root_input.is_symlink():
        return None, "source_dir must not be a symlink"
    if not root_input.exists() or not root_input.is_dir():
        return None, f"source_dir is not a directory: {spec['source_dir']}"
    root = root_input.resolve()

    def checked_path(relative: PurePosixPath, label: str) -> tuple[Path | None, str]:
        cursor = root
        for part in relative.parts:
            cursor = cursor / part
            if cursor.is_symlink():
                return None, f"symlink path rejected: {label}"
        target = root.joinpath(*relative.parts)
        try:
            target.resolve().relative_to(root)
        except ValueError:
            return None, f"source path escapes source_dir: {label}"
        return target, ""

    selected: dict[str, bool] = {}
    declared = spec.get("source_files")
    if declared is not None:
        for item in declared:
            parsed, error = _safe_relative(item, "source_files")
            if parsed is None:
                return None, error
            target, error = checked_path(parsed, item)
            if target is None:
                return None, error
            if not target.is_file():
                return None, f"source file not found: {item}"
            if target.suffix.lower() not in ALLOWED_SOURCE_SUFFIXES:
                return None, f"unsupported source suffix: {item}"
            selected[parsed.as_posix()] = parsed.suffix.lower() in COMPILE_SUFFIXES
    else:
        for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
            current = Path(dirpath)
            dirnames.sort()
            filenames.sort()
            for name in dirnames:
                if (current / name).is_symlink():
                    return None, f"symlink directory rejected: {current / name}"
            for name in filenames:
                path = current / name
                if path.is_symlink():
                    return None, f"symlink file rejected: {path.relative_to(root)}"
                if path.suffix.lower() in ALLOWED_SOURCE_SUFFIXES:
                    relative = PurePosixPath(path.relative_to(root).as_posix())
                    selected[relative.as_posix()] = (
                        relative.suffix.lower() in COMPILE_SUFFIXES
                    )
        if not selected:
            return None, "source_dir contains no supported CUDA/C++ source files"
    if not any(key.endswith(".cu") for key in selected):
        return None, "source mode requires at least one .cu file"

    # Include directories are snapshotted (source hash evidence) but only files
    # listed in source_files (or scanned) are compiled.
    for raw_dir in spec.get("include_dirs", []):
        parsed, error = _safe_relative(raw_dir, "include_dirs")
        if parsed is None:
            return None, error
        target, error = checked_path(parsed, raw_dir)
        if target is None:
            return None, error
        if not target.is_dir():
            return None, f"include dir not found: {raw_dir}"
        for dirpath, dirnames, filenames in os.walk(target, followlinks=False):
            current = Path(dirpath)
            dirnames.sort()
            filenames.sort()
            for name in dirnames:
                if (current / name).is_symlink():
                    return None, f"symlink directory rejected: {current / name}"
            for name in filenames:
                file_path = current / name
                if file_path.is_symlink():
                    return None, f"symlink file rejected: {file_path.relative_to(root)}"
                relative = PurePosixPath(file_path.relative_to(root).as_posix())
                key = relative.as_posix()
                if key not in selected:
                    selected[key] = False

    license_ref = spec.get("license_text_ref")
    if license_ref is not None:
        parsed, error = _safe_relative(license_ref, "license_text_ref")
        if parsed is None:
            return None, error
        license_path, error = checked_path(parsed, license_ref)
        if license_path is None:
            return None, error
        if not license_path.is_file():
            return None, f"license text ref not found: {license_ref}"
        selected.setdefault(parsed.as_posix(), False)

    if len(selected) > MAX_SOURCE_FILES:
        return None, "source tree exceeds file limit"
    entries: list[dict[str, Any]] = []
    total = 0
    for key in sorted(selected):
        path = root.joinpath(*PurePosixPath(key).parts)
        data = path.read_bytes()
        total += len(data)
        if total > MAX_SOURCE_BYTES:
            return None, "source tree exceeds size limit"
        entries.append(
            {
                "path": key,
                "sha256": sha256_hex(data),
                "size_bytes": len(data),
                "compile": selected[key],
                "_data": data,
            }
        )
    snapshot = _canonical_snapshot(
        [(entry["path"], entry["_data"]) for entry in entries]
    )
    public_entries = [
        {key: value for key, value in entry.items() if key != "_data"}
        for entry in entries
    ]
    return (
        {
            "root": root,
            "files": public_entries,
            "_contents": {entry["path"]: entry["_data"] for entry in entries},
            "snapshot": snapshot,
            "source_tree_hash": sha256_hex(snapshot),
        },
        "",
    )


def _canonical_snapshot(entries: list[tuple[str, bytes]]) -> bytes:
    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w") as archive:
            for relative, data in sorted(entries, key=lambda item: item[0]):
                info = tarfile.TarInfo(relative)
                info.uid = info.gid = 0
                info.uname = info.gname = ""
                info.mtime = 0
                info.mode = 0o644
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


# ---------------------------------------------------------------------------
# Controlled compiler driver


def _resolve_toolchain(
    spec: dict[str, Any]
) -> tuple[dict[str, Any] | None, str]:
    candidates: list[str] = []
    if spec.get("cuda_home"):
        candidates.append(str(spec["cuda_home"]))
    for name in ("WARP_GAUGE_CUDA_HOME", "CUDA_HOME", "CUDA_PATH"):
        value = os.environ.get(name)
        if value:
            candidates.append(value)
    which = shutil.which("nvcc")
    if which:
        candidates.append(str(Path(which).resolve().parent.parent))
    candidates.append("/usr/local/cuda")
    target_arch = spec["target_arch"]
    compute_arch = "compute_" + target_arch.split("_", 1)[1]
    errors: list[str] = []
    seen: set[str] = set()
    for candidate in candidates:
        key = str(Path(candidate))
        if key in seen:
            continue
        seen.add(key)
        home = Path(candidate)
        nvcc = home / "bin" / "nvcc"
        if not nvcc.is_file() or not os.access(nvcc, os.X_OK):
            errors.append(f"{nvcc}: not found")
            continue
        version_result = subprocess.run(
            [str(nvcc), "--version"], capture_output=True, text=True, check=False
        )
        if version_result.returncode != 0:
            errors.append(f"{nvcc}: --version failed")
            continue
        version_text = (version_result.stdout + version_result.stderr).strip()
        match = _CUDA_RELEASE_RE.search(version_text)
        if not match:
            errors.append(f"{nvcc}: could not parse CUDA version")
            continue
        major, minor = int(match.group(1)), int(match.group(2))
        if (major, minor) < (12, 8):
            errors.append(f"{nvcc}: CUDA {major}.{minor} is older than 12.8")
            continue
        arch_result = subprocess.run(
            [str(nvcc), "--list-gpu-arch"], capture_output=True, text=True, check=False
        )
        archs = set(re.findall(r"compute_\d+", arch_result.stdout + arch_result.stderr))
        if compute_arch not in archs:
            errors.append(f"{nvcc}: does not support {compute_arch}")
            continue
        release_line = next(
            (
                line
                for line in version_text.splitlines()
                if "release" in line.lower()
            ),
            version_text.splitlines()[0] if version_text else "unknown",
        )
        patch = match.group(3) or "0"
        return (
            {
                "home": home,
                "nvcc": nvcc,
                "version": f"{major}.{minor}.{patch}",
                "version_line": release_line,
                "version_text": version_text,
                "target_arch": target_arch,
                "compute_arch": compute_arch,
            },
            "",
        )
    return None, "no isolated CUDA >=12.8 toolchain supports target arch: " + "; ".join(
        errors or ["not found"]
    )


def _torch_build_context() -> tuple[dict[str, Any] | None, str]:
    try:
        import torch
    except Exception as exc:  # noqa: BLE001 - optional runtime dependency
        return None, f"torch is required for local CUDA build: {type(exc).__name__}: {exc}"
    if getattr(torch.version, "cuda", None) is None:
        return None, "torch is not a CUDA build"
    try:
        from torch.utils import cpp_extension
    except Exception as exc:  # noqa: BLE001
        return None, f"torch cpp_extension unavailable: {type(exc).__name__}: {exc}"
    nvidia_includes: list[str] = []
    site_packages = Path(torch.__file__).resolve().parent.parent
    nvidia_root = site_packages / "nvidia"
    if nvidia_root.is_dir():
        for child in sorted(nvidia_root.iterdir()):
            include_dir = child / "include"
            if include_dir.is_dir():
                nvidia_includes.append(str(include_dir))
    return (
        {
            "torch": torch,
            "torch_version": str(torch.__version__),
            "torch_cuda": str(torch.version.cuda),
            "include_paths": [*cpp_extension.include_paths(), *nvidia_includes],
            "library_paths": list(cpp_extension.library_paths()),
            "cxx11_abi": int(torch._C._GLIBCXX_USE_CXX11_ABI),
            "python_include": sysconfig.get_path("include"),
        },
        "",
    )


def _generated_binding(spec: dict[str, Any]) -> str:
    entry = spec["entry_function"]
    call_style = spec["call_style"]
    if call_style == "attention":
        declaration = (
            f"torch::Tensor {entry}(torch::Tensor q, torch::Tensor k, "
            "torch::Tensor v, bool causal, double scale);"
        )
    elif call_style == "gemm":
        declaration = f"torch::Tensor {entry}(torch::Tensor a, torch::Tensor b);"
    else:
        declaration = f"torch::Tensor {entry}(torch::Tensor x);"
    return (
        "#include <torch/extension.h>\n"
        f"{declaration}\n"
        "PYBIND11_MODULE(TORCH_EXTENSION_NAME, m) {\n"
        f'    m.def("{entry}", &{entry}, "WarpGauge local CUDA entry");\n'
        "}\n"
    )


def _run_logged_command(
    command: list[str], log: list[str], timeout: int
) -> tuple[bool, str]:
    log.append("$ " + shlex.join(command))
    try:
        result = subprocess.run(
            command, capture_output=True, text=True, timeout=timeout, check=False
        )
    except subprocess.TimeoutExpired as exc:
        stdout = exc.stdout.decode("utf-8", "replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        stderr = exc.stderr.decode("utf-8", "replace") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
        log.append(stdout)
        log.append(stderr)
        log.append(f"[timeout after {timeout}s]")
        return False, f"nvcc command timed out after {timeout}s"
    except OSError as exc:
        log.append(f"[os error] {exc}")
        return False, f"compiler invocation failed: {exc}"
    if result.stdout:
        log.append(result.stdout.rstrip())
    if result.stderr:
        log.append(result.stderr.rstrip())
    if result.returncode != 0:
        tail = (result.stderr or result.stdout or "").strip().splitlines()
        message = tail[-1] if tail else f"exit code {result.returncode}"
        return False, f"compiler command failed ({result.returncode}): {message}"
    return True, ""


def _compile_extension(
    spec: dict[str, Any],
    collected: dict[str, Any],
    module_name: str,
    toolchain: dict[str, Any],
    context: dict[str, Any],
    workdir: Path,
) -> dict[str, Any]:
    log: list[str] = []
    nvcc = toolchain["nvcc"]
    cuda_home = toolchain["home"]
    include_paths = [
        context["python_include"],
        str(cuda_home / "include"),
        str(cuda_home / "targets/x86_64-linux/include"),
        *[
            str(workdir / "src" / PurePosixPath(item))
            for item in spec.get("include_dirs", [])
        ],
        *context["include_paths"],
    ]
    spec_include_paths = {
        str(workdir / "src" / PurePosixPath(item))
        for item in spec.get("include_dirs", [])
    }
    deduped_includes: list[str] = []
    for item in include_paths:
        if (
            item
            and item not in deduped_includes
            and (item in spec_include_paths or Path(item).is_dir())
        ):
            deduped_includes.append(item)
    include_paths = deduped_includes
    library_paths: list[str] = []
    for item in [
        *context["library_paths"],
        str(cuda_home / "lib64"),
        str(cuda_home / "targets/x86_64-linux/lib"),
    ]:
        if item and item not in library_paths and Path(item).is_dir():
            library_paths.append(item)
    base_flags = [
        "-std=c++17",
        "-O2",
        "-Xcompiler",
        "-fPIC",
        "-DTORCH_API_INCLUDE_EXTENSION_H",
        f"-DTORCH_EXTENSION_NAME={module_name}",
        f"-D_GLIBCXX_USE_CXX11_ABI={context['cxx11_abi']}",
        "-gencode",
        f"arch={toolchain['compute_arch']},code={toolchain['target_arch']}",
        "--expt-relaxed-constexpr",
        "-Wno-deprecated-gpu-targets",
        *[f"-D{item}" for item in spec.get("compile_defines", [])],
        *spec.get("nvcc_flags", []),
    ]
    include_flags: list[str] = []
    for path in include_paths:
        include_flags.extend(["-I", str(path)])

    source_root = workdir / "src"
    source_root.mkdir(parents=True, exist_ok=True)
    for relative, data in collected["_contents"].items():
        target = source_root.joinpath(*PurePosixPath(relative).parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    compile_inputs: list[tuple[str, Path]] = []
    for entry in collected["files"]:
        if entry["compile"]:
            compile_inputs.append(
                (entry["path"], source_root.joinpath(*PurePosixPath(entry["path"]).parts))
            )
    if spec.get("binding_mode", "generated") == "generated":
        binding_path = source_root / "warp_gauge_binding.cpp"
        binding_path.write_text(_generated_binding(spec), encoding="utf-8")
        compile_inputs.append(("warp_gauge_binding.cpp", binding_path))
    elif not compile_inputs:
        return {
            "ok": False,
            "reason": "binding_mode=module requires at least one compiled source file",
            "log": "",
            "so_bytes": None,
            "commands": [],
            "compile_args": base_flags,
            "include_paths": include_paths,
            "library_paths": library_paths,
        }

    objects: list[Path] = []
    commands: list[list[str]] = []
    unit_logs: list[list[str]] = []
    for index, (label, source_path) in enumerate(compile_inputs):
        obj_path = workdir / f"unit_{index}.o"
        command = [
            str(nvcc),
            *base_flags,
            *include_flags,
            "-c",
            str(source_path),
            "-o",
            str(obj_path),
        ]
        commands.append(command)
        unit_logs.append([])
        objects.append(obj_path)

    def compile_unit(index: int) -> tuple[bool, str]:
        return _run_logged_command(
            commands[index], unit_logs[index], spec["timeout_seconds"]
        )

    workers = min(4, len(commands)) if commands else 1
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        results = list(pool.map(compile_unit, range(len(commands))))
    for index, unit_log in enumerate(unit_logs):
        log.extend(unit_log)
    for index, (label, _) in enumerate(compile_inputs):
        ok, error = results[index]
        if not ok:
            return {
                "ok": False,
                "reason": f"{label}: {error}",
                "log": "\n".join(log) + "\n",
                "so_bytes": None,
                "commands": commands,
                "compile_args": base_flags,
                "include_paths": include_paths,
                "library_paths": library_paths,
            }

    output_so = workdir / "kernel.so"
    link_command = [str(nvcc), "-shared", "-o", str(output_so), *map(str, objects)]
    for path in library_paths:
        link_command.extend(["-L", path, "-Xlinker", f"-rpath,{path}"])
    link_command.extend(
        [
            "-ltorch",
            "-ltorch_cpu",
            "-ltorch_python",
            "-lc10",
            "-lc10_cuda",
            "-ltorch_cuda",
            "-lcudart",
        ]
    )
    commands.append(link_command)
    ok, error = _run_logged_command(link_command, log, spec["timeout_seconds"])
    if not ok or not output_so.is_file():
        return {
            "ok": False,
            "reason": f"link: {error}",
            "log": "\n".join(log) + "\n",
            "so_bytes": None,
            "commands": commands,
            "compile_args": base_flags,
            "include_paths": include_paths,
            "library_paths": library_paths,
        }
    return {
        "ok": True,
        "reason": "",
        "log": "\n".join(log) + "\n",
        "so_bytes": output_so.read_bytes(),
        "commands": commands,
        "compile_args": base_flags,
        "include_paths": include_paths,
        "library_paths": library_paths,
    }


# ---------------------------------------------------------------------------
# Loading / verification / invocation


def _load_extension(so_path: Path, module_name: str):
    spec = importlib.util.spec_from_file_location(module_name, str(so_path))
    if spec is None or spec.loader is None:
        raise ImportError(f"could not load extension module: {so_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _tensor_dtype(torch_module, name: str):
    return {
        "fp32": torch_module.float32,
        "fp16": torch_module.float16,
        "bf16": torch_module.bfloat16,
    }[name]


def _verify_kernel(
    so_path: Path, module_name: str, spec: dict[str, Any]
) -> tuple[bool, str]:
    try:
        import torch
    except Exception as exc:  # noqa: BLE001
        return False, f"torch is not installed; cannot verify kernel: {exc}"
    if not torch.cuda.is_available():
        return False, "CUDA is not available; cannot verify kernel"
    try:
        module = _load_extension(so_path, module_name)
        function = getattr(module, spec["entry_function"], None)
        if not callable(function):
            return False, f"entry function not callable: {spec['entry_function']}"
        dtype = _tensor_dtype(torch, spec["dtype_support"][0])
        if spec["call_style"] == "attention":
            q = torch.randn(1, 1, 4, 64, device="cuda", dtype=dtype)
            out = function(q, q, q, False, 0.125)
            expected = (1, 1, 4, 64)
        elif spec["call_style"] == "gemm":
            a = torch.randn(32, 32, device="cuda", dtype=dtype)
            b = torch.randn(32, 32, device="cuda", dtype=dtype)
            out = function(a, b)
            expected = (32, 32)
        else:
            x = torch.randn(64, device="cuda", dtype=dtype)
            out = function(x)
            expected = (64,)
        torch.cuda.synchronize()
        outputs = out if isinstance(out, tuple) else (out,)
        if not outputs or any(tuple(item.shape) != expected for item in outputs):
            shapes = [tuple(item.shape) for item in outputs]
            return False, f"unexpected output shape: {shapes}"
        if not all(bool(torch.isfinite(item).all()) for item in outputs):
            return False, "built kernel produced non-finite output"
    except Exception as exc:  # noqa: BLE001 - error text is build evidence
        return False, f"{type(exc).__name__}: {exc}"
    return True, "kernel loaded and produced finite output"


def _make_local_cuda_invoke(function, call_style: str):
    if call_style == "attention":

        def invoke(q, k, v, *, causal: bool, scale: float | None = None):
            if scale is None:
                scale = float(q.shape[-1]) ** -0.5
            return function(q, k, v, bool(causal), float(scale))

        return invoke

    def invoke(*args, **kwargs):
        return function(*args, **kwargs)

    return invoke


def local_cuda_invoke(
    data_dir: Path | str, build_artifact_id: str, manifest: dict[str, Any]
):
    metadata = manifest.get("extensions", {}).get("local_cuda")
    if not isinstance(metadata, dict):
        raise ContractError("validation_error", "extensions.local_cuda", "missing metadata")
    artifact_file = metadata.get("artifact_file", "kernel.so")
    path = ArtifactStore(data_dir).resolve(f"builds/{build_artifact_id}/{artifact_file}")
    if not path.is_file():
        raise ContractError("not_found", "artifact_file", "local CUDA artifact is missing")
    expected = metadata.get("artifact_hash")
    if not isinstance(expected, str) or sha256_hex(path.read_bytes()) != expected:
        raise ContractError("hash_mismatch", "artifact_hash", "local CUDA artifact changed")
    module_name = metadata.get("module_name")
    if not isinstance(module_name, str) or not _IDENTIFIER_RE.fullmatch(module_name):
        raise ContractError("validation_error", "module_name", "invalid module name")
    entry_function = metadata.get("entry_function")
    try:
        module = _load_extension(path, module_name)
    except Exception as exc:  # noqa: BLE001
        raise ContractError(
            "validation_error", "artifact_file", f"cannot load artifact: {type(exc).__name__}: {exc}"
        ) from exc
    function = getattr(module, entry_function, None)
    if not callable(function):
        raise ContractError(
            "validation_error",
            "entry_function",
            f"entry function not callable: {entry_function}",
        )
    return _make_local_cuda_invoke(function, metadata["call_style"])


# ---------------------------------------------------------------------------
# Build orchestration


def _manifest_dependencies(
    mode: str, context: dict[str, Any] | None, toolchain: dict[str, Any] | None
) -> list[dict[str, str]]:
    torch_version = (
        context["torch_version"] if context is not None else "unavailable"
    )
    dependencies = [
        {
            "name": "torch",
            "version": torch_version,
            "source": "https://pytorch.org",
        }
    ]
    if mode == "source":
        dependencies.append(
            {
                "name": "cuda-toolkit",
                "version": toolchain["version"] if toolchain is not None else "unavailable",
                "source": "https://developer.nvidia.com/cuda-toolkit",
            }
        )
    else:
        dependencies.append(
            {
                "name": "binary-abi",
                "version": (
                    f"python{sys.version_info.major}.{sys.version_info.minor}/"
                    f"torch-{torch_version}"
                ),
                "source": "local-binary",
            }
        )
    return dependencies


_PYINIT_SYMBOL_RE = re.compile(r"\bPyInit_([A-Za-z_][A-Za-z0-9_]*)\b")


def _detect_pyinit_symbols(data: bytes, path: Path | None = None) -> list[str]:
    symbols: set[str] = set()
    if path is not None:
        try:
            result = subprocess.run(
                ["nm", "-D", "--defined-only", str(path)],
                capture_output=True,
                text=True,
                check=False,
            )
        except OSError:
            result = None
        if result is not None and result.returncode == 0:
            for line in result.stdout.splitlines():
                parts = line.split()
                if parts and parts[-1].startswith("PyInit_"):
                    symbols.add(parts[-1].removeprefix("PyInit_"))
    if not symbols:
        raw = {match.decode("ascii") for match in _PYINIT_RE.findall(data)}
        # pybind11 also emits mangled strings starting with the module init name;
        # keep only the shortest prefix symbols when one symbol prefixes another.
        symbols = {
            item
            for item in raw
            if not any(other != item and other.startswith(item) for other in raw)
        }
    return sorted(symbols)


def _local_cuda_manifest(
    candidate: dict[str, Any],
    spec: dict[str, Any],
    *,
    build_artifact_id: str | None,
    builder_digest: str,
    prebuild: bool,
    mode: str,
    module_name: str | None,
    artifact_hash: str | None,
    source_tree_hash: str | None,
    toolchain_summary: dict[str, Any] | None,
    context: dict[str, Any] | None,
) -> dict[str, Any]:
    from .retrieval import _license_payload

    source_url = candidate.get("source_url")
    if candidate.get("source_type") == "local" or str(source_url).startswith("local://"):
        manifest_source_url = None
    else:
        manifest_source_url = source_url
    extensions = {
        "candidate_id": candidate["candidate_id"],
        "builder_digest": builder_digest,
        "source_type": "local_cuda",
        "local_cuda": {
            "mode": mode,
            "component": spec["component"],
            "call_style": spec["call_style"],
            "entry_function": spec["entry_function"],
            "module_name": module_name,
            "binding_mode": spec.get("binding_mode", "generated"),
            "artifact_file": "kernel.so",
            "artifact_hash": artifact_hash,
            "source_tree_hash": source_tree_hash,
            "target_arch": spec["target_arch"],
            "toolchain": toolchain_summary,
            "reproducibility": (
                "source_build" if mode == "source" else "binary_only_weaker"
            ),
        },
    }
    if prebuild:
        extensions["prebuild"] = True
    candidate_extensions = candidate.get("extensions", {})
    if isinstance(candidate_extensions, dict):
        revision_id = candidate_extensions.get("revision_id")
        if isinstance(revision_id, str) and _HEX64_RE.fullmatch(revision_id):
            extensions["revision_id"] = revision_id
            content_hash = candidate_extensions.get("revision_content_hash")
            if isinstance(content_hash, str) and _HEX64_RE.fullmatch(content_hash):
                extensions["revision_content_hash"] = content_hash
            parent = candidate_extensions.get("parent_revision_id")
            if isinstance(parent, str) and _HEX64_RE.fullmatch(parent):
                extensions["parent_revision_id"] = parent
    manifest = {
        "schema_version": "implementation_manifest@1",
        "name": spec.get("manifest_name")
        or f"local-cuda-{spec['component']}-{spec['entry_function']}",
        "component": spec["component"],
        "language": "cuda_cpp",
        "visibility": candidate["visibility"],
        "license": _license_payload(
            candidate["license"], spec.get("license_text_ref")
        ),
        "dtype_support": spec["dtype_support"],
        "shape_constraints": spec["shape_constraints"],
        "alignment_constraints": {},
        "build_mode": mode,
        "build_dependencies": _manifest_dependencies(mode, context, toolchain_summary),
        "source_url": manifest_source_url,
        "source_commit": candidate.get("fixed_commit"),
        "build_artifact_id": build_artifact_id,
        "adapter_version": LOCAL_CUDA_ADAPTER_VERSION,
        "extensions": extensions,
    }
    return normalize_manifest(manifest)


def _builder_digest(descriptor: dict[str, Any]) -> str:
    return "sha256:" + sha256_hex(canonical_json(descriptor))


def _failed_impl_id(candidate_id: str, reason: str) -> str:
    return content_id({"candidate_id": candidate_id, "local_cuda_error": reason})


def _existing_failure(
    store,
    candidate: dict[str, Any],
    *,
    reason: str,
    build_mode: str,
    extensions: dict[str, Any] | None = None,
) -> dict[str, Any]:
    from .retrieval import _build_record

    descriptor = {
        "build_mode": build_mode,
        "builder": "local-cuda-build@1",
        "candidate_id": candidate["candidate_id"],
        "error": reason,
    }
    build = _build_record(
        candidate_id=candidate["candidate_id"],
        impl_id=_failed_impl_id(candidate["candidate_id"], reason),
        source_commit=candidate.get("fixed_commit"),
        builder_digest=_builder_digest(descriptor),
        status="failed",
        build_mode=build_mode,
        artifact_hash=None,
        reason=reason,
        extensions=extensions or {"source_type": "local_cuda"},
    )
    store.builds.append(build)
    return build


def _write_build_artifacts(
    data_dir: Path,
    build: dict[str, Any],
    *,
    candidate: dict[str, Any],
    descriptor: dict[str, Any],
    verification: dict[str, Any],
    prebuild: dict[str, Any] | None,
    impl_id: str,
    snapshot: bytes | None = None,
    log_text: str = "",
    kernel_bytes: bytes | None = None,
    extra: dict[str, Any] | None = None,
) -> None:
    artifacts = ArtifactStore(data_dir)
    build_dir = f"builds/{build['build_artifact_id']}"
    report: dict[str, Any] = {
        "build_artifact_id": build["build_artifact_id"],
        "candidate": candidate,
        "builder": descriptor,
        "verification": verification,
        "prebuild_manifest": prebuild,
        "prebuild_impl_id": impl_id,
    }
    if snapshot is not None:
        report["snapshot"] = artifacts.put_bytes(
            f"{build_dir}/source.tar.gz", snapshot, "application/gzip"
        )
    if log_text:
        report["build_log"] = artifacts.put_bytes(
            f"{build_dir}/build.log", log_text.encode("utf-8"), "text/plain"
        )
    if kernel_bytes is not None:
        report["kernel"] = artifacts.put_bytes(
            f"{build_dir}/kernel.so",
            kernel_bytes,
            "application/x-sharedlib",
        )
    if extra:
        report.update(extra)
    artifacts.put_bytes(
        f"{build_dir}/build_report.json",
        canonical_json(report).encode("utf-8"),
        "application/json",
    )
    if prebuild is not None:
        artifacts.put_bytes(
            f"{build_dir}/prebuild_manifest.json",
            canonical_json(prebuild).encode("utf-8"),
            "application/json",
        )


def _finalize_manifest(
    data_dir: Path,
    build_artifact_id: str,
    final_manifest: dict[str, Any],
) -> None:
    from .retrieval import _append_manifest

    artifacts = ArtifactStore(data_dir)
    artifacts.put_bytes(
        f"builds/{build_artifact_id}/manifest.json",
        canonical_json(final_manifest).encode("utf-8"),
        "application/json",
    )
    _append_manifest(data_dir, final_manifest, implementation_id(final_manifest))


def build_local_cuda_candidate(
    data_dir: Path,
    candidate: dict[str, Any],
    spec: dict[str, Any],
    store,
) -> dict[str, Any]:
    from .retrieval import _build_record

    candidate_id = candidate["candidate_id"]
    mode = spec["mode"]
    build_extensions_base = {
        "source_type": "local_cuda",
        "local_cuda": {
            "mode": mode,
            "component": spec["component"],
            "call_style": spec["call_style"],
            "entry_function": spec["entry_function"],
            "reproducibility": "source_build" if mode == "source" else "binary_only_weaker",
        },
        "entry_function": spec["entry_function"],
        "component": spec["component"],
    }

    if mode == "source":
        collected, collect_error = _collect_source_files(spec)
        if collected is None:
            return _existing_failure(
                store,
                candidate,
                reason=f"source collection failed: {collect_error}",
                build_mode="source",
                extensions=build_extensions_base,
            )
        toolchain, toolchain_error = _resolve_toolchain(spec)
        context, context_error = _torch_build_context()
        module_name = spec.get("module_name") or f"wg_local_{candidate_id[:12]}"
        source_tree_hash = collected["source_tree_hash"]
        source_snapshot = collected["snapshot"]
        source_files = collected["files"]
        descriptor: dict[str, Any] = {
            "build_mode": "source",
            "builder": "local-cuda-source-build@1",
            "candidate_id": candidate_id,
            "component": spec["component"],
            "call_style": spec["call_style"],
            "entry_function": spec["entry_function"],
            "module_name": module_name,
            "binding_mode": spec.get("binding_mode", "generated"),
            "target_arch": spec["target_arch"],
            "include_dirs": spec.get("include_dirs", []),
            "compile_defines": spec.get("compile_defines", []),
            "nvcc_flags": spec.get("nvcc_flags", []),
            "source_files": source_files,
            "source_tree_hash": source_tree_hash,
            "python": sys.version.split()[0],
            "torch": context["torch_version"] if context else "unavailable",
            "torch_cuda": context["torch_cuda"] if context else "unavailable",
            "cxx11_abi": context["cxx11_abi"] if context else None,
            "nvcc_version": toolchain["version"] if toolchain else "unavailable",
            "compile_args": None,
        }
        compile_result: dict[str, Any] | None = None
        failure_reason = ""
        log_text = ""
        if toolchain is None:
            failure_reason = toolchain_error
            log_text = toolchain_error + "\n"
        elif context is None:
            failure_reason = context_error
            log_text = context_error + "\n"
        else:
            with tempfile.TemporaryDirectory(prefix="warp-gauge-local-cuda-") as tmp:
                compile_result = _compile_extension(
                    spec, collected, module_name, toolchain, context, Path(tmp)
                )
                log_text = compile_result["log"]
                descriptor["compile_args"] = compile_result["compile_args"]
                descriptor["library_paths"] = compile_result["library_paths"]
                if not compile_result["ok"]:
                    failure_reason = compile_result["reason"]
                else:
                    verify_path = Path(tmp) / "kernel.so"
                    verify_path.write_bytes(compile_result["so_bytes"])
                    ok, detail = _verify_kernel(verify_path, module_name, spec)
                    descriptor["verification"] = {
                        "status": "passed" if ok else "failed",
                        "detail": detail,
                    }
                    if not ok:
                        failure_reason = f"verification failed: {detail}"
        toolchain_summary = (
            {
                "nvcc": str(toolchain["nvcc"]),
                "version": toolchain["version"],
                "version_line": toolchain["version_line"],
                "cuda_home": str(toolchain["home"]),
                "target_arch": toolchain["target_arch"],
            }
            if toolchain is not None
            else None
        )
        descriptor["nvcc_version"] = (
            toolchain["version"] if toolchain is not None else "unavailable"
        )
        descriptor["toolchain"] = toolchain_summary
        builder_digest = _builder_digest(descriptor)
        prebuild = _local_cuda_manifest(
            candidate,
            spec,
            build_artifact_id=None,
            builder_digest=builder_digest,
            prebuild=True,
            mode="source",
            module_name=module_name,
            artifact_hash=None,
            source_tree_hash=source_tree_hash,
            toolchain_summary=toolchain_summary,
            context=context,
        )
        impl_id = implementation_id(prebuild)
        built = not failure_reason
        so_bytes = compile_result["so_bytes"] if compile_result and built else None
        artifact_hash = sha256_hex(so_bytes) if so_bytes is not None else None
        build_extensions = {
            **build_extensions_base,
            "local_cuda": {
                **build_extensions_base["local_cuda"],
                "module_name": module_name,
                "binding_mode": spec.get("binding_mode", "generated"),
                "artifact_file": "kernel.so",
                "artifact_hash": artifact_hash,
                "source_tree_hash": source_tree_hash,
                "source_files": source_files,
                "toolchain": toolchain_summary,
                "compile_args": descriptor.get("compile_args"),
                "reproducibility": "source_build",
            },
        }
        build = _build_record(
            candidate_id=candidate_id,
            impl_id=impl_id,
            source_commit=candidate.get("fixed_commit"),
            builder_digest=builder_digest,
            status="built" if built else "failed",
            build_mode="source",
            artifact_hash=artifact_hash,
            reason=None if built else failure_reason,
            extensions=build_extensions,
        )
        _write_build_artifacts(
            data_dir,
            build,
            candidate=candidate,
            descriptor=descriptor,
            verification={
                "status": "passed" if built else "failed",
                "detail": descriptor.get("verification", {}).get("detail", failure_reason),
            },
            prebuild=prebuild,
            impl_id=impl_id,
            snapshot=source_snapshot,
            log_text=log_text,
            kernel_bytes=so_bytes if built else None,
            extra={"source_tree_hash": source_tree_hash, "source_files": source_files},
        )
        if built:
            final_manifest = _local_cuda_manifest(
                candidate,
                spec,
                build_artifact_id=build["build_artifact_id"],
                builder_digest=builder_digest,
                prebuild=False,
                mode="source",
                module_name=module_name,
                artifact_hash=artifact_hash,
                source_tree_hash=source_tree_hash,
                toolchain_summary=toolchain_summary,
                context=context,
            )
            final_manifest["extensions"]["prebuild_impl_id"] = impl_id
            final_manifest = normalize_manifest(final_manifest)
            _finalize_manifest(data_dir, build["build_artifact_id"], final_manifest)
        store.builds.append(build)
        return build

    # Binary registration mode
    raw_binary = Path(spec["binary_path"])
    if not raw_binary.is_absolute():
        raw_binary = Path.cwd() / raw_binary
    failure_reason = ""
    binary_bytes: bytes | None = None
    if raw_binary.is_symlink():
        failure_reason = "binary_path must not be a symlink"
    elif not raw_binary.exists() or not raw_binary.is_file():
        failure_reason = f"binary not found: {spec['binary_path']}"
    elif raw_binary.suffix != ".so":
        failure_reason = "binary_path must end with .so"
    else:
        binary_bytes = raw_binary.read_bytes()
        if len(binary_bytes) > MAX_BINARY_BYTES:
            failure_reason = "binary exceeds size limit"
            binary_bytes = None
    actual_binary_hash = (
        sha256_hex(binary_bytes) if binary_bytes is not None else None
    )
    module_name = spec.get("module_name")
    if not failure_reason and binary_bytes is not None:
        if actual_binary_hash and spec.get("expected_binary_sha256"):
            expected = spec["expected_binary_sha256"]
            normalized_expected = (
                expected.removeprefix("sha256:")
                if expected.startswith("sha256:")
                else expected
            )
            if normalized_expected != actual_binary_hash:
                failure_reason = (
                    "binary hash mismatch: expected "
                    f"sha256:{normalized_expected} got sha256:{actual_binary_hash}"
                )
    if not failure_reason and binary_bytes is not None:
        if not binary_bytes.startswith(b"\x7fELF"):
            failure_reason = "binary is not an ELF shared object"
        elif len(binary_bytes) < 64 or binary_bytes[4] != 2:
            failure_reason = "binary must be a 64-bit ELF shared object"
        elif int.from_bytes(binary_bytes[18:20], "little") != 62:
            failure_reason = "binary ELF machine is not x86_64"
        elif binary_bytes[5] != 1:
            failure_reason = "binary ELF must be little endian"
    if not failure_reason and binary_bytes is not None:
        symbols = _detect_pyinit_symbols(binary_bytes, raw_binary)
        if module_name is not None:
            if module_name not in symbols:
                failure_reason = (
                    f"PyInit_{module_name} symbol not found in binary"
                )
        elif not symbols:
            failure_reason = "binary is not a Python extension module (missing PyInit_ symbol)"
        elif len(symbols) > 1:
            failure_reason = (
                "binary has multiple PyInit_ symbols; declare extensions.local_cuda.module_name"
            )
        else:
            module_name = symbols[0]
    context, context_error = _torch_build_context()
    verification_detail = ""
    if not failure_reason:
        if binary_bytes is None or module_name is None:
            failure_reason = "binary validation failed"
        elif context is None:
            failure_reason = context_error
            verification_detail = context_error
        else:
            with tempfile.TemporaryDirectory(prefix="warp-gauge-local-bin-") as tmp:
                verify_path = Path(tmp) / "kernel.so"
                verify_path.write_bytes(binary_bytes)
                ok, detail = _verify_kernel(verify_path, module_name, spec)
                verification_detail = detail
                if not ok:
                    failure_reason = f"verification failed: {detail}"
    elif context is None:
        verification_detail = failure_reason

    descriptor = {
        "build_mode": "binary",
        "builder": "local-cuda-binary@1",
        "candidate_id": candidate_id,
        "component": spec["component"],
        "call_style": spec["call_style"],
        "entry_function": spec["entry_function"],
        "module_name": module_name,
        "python": sys.version.split()[0],
        "torch": context["torch_version"] if context else "unavailable",
        "torch_cuda": context["torch_cuda"] if context else "unavailable",
        "cxx11_abi": context["cxx11_abi"] if context else None,
        "binary_sha256": f"sha256:{actual_binary_hash}" if actual_binary_hash else None,
        "reproducibility": "binary_only_weaker",
        "verification": {
            "status": "failed" if failure_reason else "passed",
            "detail": verification_detail or failure_reason,
        },
    }
    builder_digest = _builder_digest(descriptor)
    toolchain_summary = None
    prebuild = _local_cuda_manifest(
        candidate,
        spec,
        build_artifact_id=None,
        builder_digest=builder_digest,
        prebuild=True,
        mode="binary",
        module_name=module_name,
        artifact_hash=None,
        source_tree_hash=None,
        toolchain_summary=toolchain_summary,
        context=context,
    )
    impl_id = implementation_id(prebuild)
    built = not failure_reason
    artifact_hash = actual_binary_hash if built and actual_binary_hash else None
    build_extensions = {
        **build_extensions_base,
        "local_cuda": {
            **build_extensions_base["local_cuda"],
            "module_name": module_name,
            "binding_mode": "generated",
            "artifact_file": "kernel.so",
            "artifact_hash": artifact_hash,
            "binary_sha256": actual_binary_hash,
            "reproducibility": "binary_only_weaker",
        },
    }
    build = _build_record(
        candidate_id=candidate_id,
        impl_id=impl_id,
        source_commit=candidate.get("fixed_commit"),
        builder_digest=builder_digest,
        status="built" if built else "failed",
        build_mode="binary",
        artifact_hash=artifact_hash,
        reason=None if built else failure_reason,
        extensions=build_extensions,
    )
    _write_build_artifacts(
        data_dir,
        build,
        candidate=candidate,
        descriptor=descriptor,
        verification={
            "status": "passed" if built else "failed",
            "detail": verification_detail or failure_reason,
        },
        prebuild=prebuild,
        impl_id=impl_id,
        log_text=(verification_detail or failure_reason or "binary verification passed") + "\n",
        kernel_bytes=binary_bytes if built else None,
        extra={
            "binary_sha256": actual_binary_hash,
            "reproducibility": "binary_only_weaker",
        },
    )
    if built:
        final_manifest = _local_cuda_manifest(
            candidate,
            spec,
            build_artifact_id=build["build_artifact_id"],
            builder_digest=builder_digest,
            prebuild=False,
            mode="binary",
            module_name=module_name,
            artifact_hash=artifact_hash,
            source_tree_hash=None,
            toolchain_summary=toolchain_summary,
            context=context,
        )
        final_manifest["extensions"]["prebuild_impl_id"] = impl_id
        final_manifest = normalize_manifest(final_manifest)
        _finalize_manifest(data_dir, build["build_artifact_id"], final_manifest)
    store.builds.append(build)
    return build
