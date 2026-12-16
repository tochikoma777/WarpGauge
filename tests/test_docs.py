"""pytest 入口：复用零依赖校验脚本，便于 CI 与本地单测统一口径。"""

import importlib.util
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "check_docs.py"


def _load_check_docs():
    spec = importlib.util.spec_from_file_location("check_docs", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_bootstrap_docs_complete():
    result = subprocess.run(
        [sys.executable, str(SCRIPT)],
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, (
        f"启动包文档校验失败:\n{result.stdout}\n{result.stderr}"
    )


def test_current_task_card_matches_state():
    check_docs = _load_check_docs()
    assert check_docs.check_task_card(check_docs.ROOT) == []


def test_task_card_gate_rejects_stale_title(tmp_path):
    check_docs = _load_check_docs()
    (tmp_path / "docs" / "任务卡").mkdir(parents=True)
    (tmp_path / "docs" / "状态.md").write_text(
        "| 当前阶段任务卡 | `docs/任务卡/任务卡-阶段10-UI门面完善与交互体验.md`（待 `/start`） |\n",
        encoding="utf-8",
    )
    (tmp_path / "docs" / "任务卡" / "任务卡-阶段10-UI门面完善与交互体验.md").write_text(
        "\n".join(
            [
                "# 阶段 10 任务卡：L7 结项审查",
                *[f"## {index}. 章节" for index in range(8)],
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    failures = check_docs.check_task_card(tmp_path)
    assert any("标题与文件名不一致" in item for item in failures), failures
