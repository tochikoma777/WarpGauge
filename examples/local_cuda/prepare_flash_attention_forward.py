#!/usr/bin/env python3
"""Prepare a controlled forward-only FlashAttention source tree.

The input must be the fixed PyPI sdist ``flash_attn-2.8.3.post2.tar.gz``
(sha256 checked below). The script copies only ``csrc/flash_attn``,
``csrc/cutlass/include`` and ``LICENSE`` into the destination, then applies a
documented forward-only build patch to ``flash_api.cpp``:

- keep only head_dim <= 64 dispatch for the forward path;
- remove backward entry points (forward-only verification target);
- expose ``warp_gauge_flash_fwd(q, k, v, causal, scale)`` adapting WarpGauge
  attention tensor layout ``[B, H, L, D]`` to FlashAttention's ``[B, L, H, D]``.

No upstream ``setup.py`` or shell build script is executed by WarpGauge; the
platform later compiles the selected sources with fixed nvcc invocations.
"""

from __future__ import annotations

import hashlib
import shutil
import sys
import tarfile
from pathlib import Path

EXPECTED_SHA256 = "d0f9f0b08a986cdeadbffcf5ec8b3a8f514366c68ad1853d3ab061bc83cc340b"

OLD_RUN = '''void run_mha_fwd(Flash_fwd_params &params, cudaStream_t stream, bool force_split_kernel=false) {
    FP16_SWITCH(!params.is_bf16, [&] {
        HEADDIM_SWITCH(params.d, [&] {
            BOOL_SWITCH(params.is_causal, Is_causal, [&] {
                if (params.num_splits <= 1 && !force_split_kernel) {  // If we don't set it num_splits == 0
                    run_mha_fwd_<elem_type, kHeadDim, Is_causal>(params, stream);
                } else {
                    run_mha_fwd_splitkv_dispatch<elem_type, kHeadDim, Is_causal>(params, stream);
                }
            });
        });
    });
}'''

NEW_RUN = '''void run_mha_fwd(Flash_fwd_params &params, cudaStream_t stream, bool force_split_kernel=false) {
    TORCH_CHECK(params.d > 32 && params.d <= 64,
                "forward-only build supports only head_dim <= 64 (>32)");
    FP16_SWITCH(!params.is_bf16, [&] {
        constexpr static int kHeadDim = 64;
        BOOL_SWITCH(params.is_causal, Is_causal, [&] {
            run_mha_fwd_<elem_type, kHeadDim, Is_causal>(params, stream);
        });
    });
}'''

WRAPPER = '''
torch::Tensor warp_gauge_flash_fwd(torch::Tensor q, torch::Tensor k, torch::Tensor v, bool causal, double scale) {
    auto q_t = q.transpose(1, 2);
    auto k_t = k.transpose(1, 2);
    auto v_t = v.transpose(1, 2);
    std::optional<at::Tensor> out_opt = std::nullopt;
    std::optional<at::Tensor> alibi_opt = std::nullopt;
    std::optional<at::Generator> gen_opt = std::nullopt;
    auto out = mha_fwd(q_t, k_t, v_t, out_opt, alibi_opt, 0.0f,
                       static_cast<float>(scale), causal, -1, -1, 0.0f, false, gen_opt);
    return out[0].transpose(1, 2);
}
'''


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: prepare_flash_attention_forward.py <sdist.tar.gz> <dest-dir>")
        return 2
    tarball = Path(sys.argv[1])
    dest = Path(sys.argv[2])
    digest = hashlib.sha256(tarball.read_bytes()).hexdigest()
    if digest != EXPECTED_SHA256:
        print(f"sdist sha256 mismatch: expected {EXPECTED_SHA256} got {digest}")
        return 1
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    with tarfile.open(tarball, mode="r:gz") as archive:
        members = archive.getmembers()
        tops = {member.name.split("/", 1)[0] for member in members}
        if len(tops) != 1:
            print("sdist must have a single top-level directory")
            return 1
        top = next(iter(tops))
        wanted_prefixes = (
            f"{top}/csrc/flash_attn/",
            f"{top}/csrc/cutlass/include/",
        )
        for member in members:
            if member.name == f"{top}/LICENSE":
                target = dest / "LICENSE"
            elif member.name.startswith(wanted_prefixes):
                target = dest / member.name[len(top) + 1 :]
            else:
                continue
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            elif member.isfile():
                target.parent.mkdir(parents=True, exist_ok=True)
                source = archive.extractfile(member)
                if source is None:
                    return 1
                target.write_bytes(source.read())
    api_path = dest / "csrc" / "flash_attn" / "flash_api.cpp"
    text = api_path.read_text(encoding="utf-8")
    if OLD_RUN not in text:
        print("run_mha_fwd block not found; source commit mismatch")
        return 1
    text = text.replace(OLD_RUN, NEW_RUN, 1)
    start = text.index("void run_mha_bwd(Flash_bwd_params &params, cudaStream_t stream) {")
    end = text.index("std::vector<at::Tensor>\nmha_fwd_kvcache(at::Tensor &q,")
    text = text[:start] + text[end:]
    text = text.replace(
        '    m.def("bwd", &FLASH_NAMESPACE::mha_bwd, "Backward pass");\n', ""
    )
    text = text.replace(
        '    m.def("varlen_bwd", &FLASH_NAMESPACE::mha_varlen_bwd, "Backward pass (variable length)");\n',
        "",
    )
    marker = "} // namespace FLASH_NAMESPACE"
    if marker not in text:
        print("namespace marker not found")
        return 1
    text = text.replace(marker, WRAPPER + marker, 1)
    old_binding = (
        'PYBIND11_MODULE(TORCH_EXTENSION_NAME, m) {\n'
        '    m.doc() = "FlashAttention";\n'
        '    m.def("fwd", &FLASH_NAMESPACE::mha_fwd, "Forward pass");'
    )
    new_binding = (
        'PYBIND11_MODULE(TORCH_EXTENSION_NAME, m) {\n'
        '    m.doc() = "FlashAttention forward-only controlled build";\n'
        '    m.def("warp_gauge_flash_fwd", &FLASH_NAMESPACE::warp_gauge_flash_fwd, "WarpGauge entry");\n'
        '    m.def("fwd", &FLASH_NAMESPACE::mha_fwd, "Forward pass");'
    )
    if old_binding not in text:
        print("bindings block not found")
        return 1
    text = text.replace(old_binding, new_binding, 1)
    api_path.write_text(text, encoding="utf-8")
    print(f"prepared {dest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
