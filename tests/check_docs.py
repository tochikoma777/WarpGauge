#!/usr/bin/env python3
"""启动包文档校验（零依赖，stdlib only）。

检查：必生成件齐全；需文档头的文档具备八要素；本地输入件存在。
CI 会跳过未入库的负责人输入件，避免全新 clone 因只读输入件缺失而失败。
未通过时逐条打印差距并以非零码退出。
"""

from pathlib import Path
import os
import re
import sys

ROOT = Path(__file__).resolve().parent.parent

# 负责人提供、只读、不入库的输入件；本地开发必须存在，CI 跳过。
LOCAL_INPUT_PATHS = [
    "从0到1开发流程与规范.md",
    "WarpGauge_原始需求.md",
]

# 必存在路径（核心文档、命令、CI、工程文件、启动验收报告）；任务卡会随 /end 归档，不作静态必存在项。
REQUIRED_PATHS = [
    "docs/参考/原始需求.md",
    "docs/参考/协作规程.md",
    "docs/参考/输出规范.md",
    "docs/参考/经验库/全量.md",
    "docs/参考/经验库/执行版.md",
    "docs/决策台账.md",
    "docs/设计方案.md",
    "docs/执行手册.md",
    "docs/文档维护日志.md",
    "docs/状态.md",
    "docs/记录/数据源手册.md",
    "docs/记录/开发日志.md",
    "docs/记录/成本预算.md",
    "docs/记录/经验固化.md",
    "docs/记录/功能总览.md",
    "docs/记录/验收报告/README.md",
    "docs/记录/验收报告/阶段-1-—-2026-12-11.md",
    "docs/记录/验收报告/阶段2-—-2026-12-11.md",
    "docs/记录/验收报告/阶段3-—-2026-12-12.md",
    "CODEBUDDY.md",
    "README.md",
    "CONTRIBUTING.md",
    "CHANGELOG.md",
    "LICENSE",
    ".gitignore",
    ".codebuddy/commands/start.md",
    ".codebuddy/commands/end.md",
    ".github/workflows/pr-smoke.yml",
    "tests/check_docs.py",
    "tests/test_docs.py",
    "pyproject.toml",
]

# 必须具备文档头八要素的文档（不含输入件、命令、工程文件、验收报告正文；README.md 为对外 Landing page，不强制文档头）
HEADER_DOCS = [
    "docs/参考/原始需求.md",
    "docs/决策台账.md",
    "docs/设计方案.md",
    "docs/执行手册.md",
    "docs/文档维护日志.md",
    "docs/状态.md",
    "docs/记录/数据源手册.md",
    "docs/记录/开发日志.md",
    "docs/记录/成本预算.md",
    "docs/记录/经验固化.md",
    "docs/记录/功能总览.md",
    "docs/记录/验收报告/README.md",
    "CODEBUDDY.md",
    "CONTRIBUTING.md",
    "CHANGELOG.md",
]

HEADER_MARKERS = [
    "文件名",
    "当前版本",
    "对应 tag",
    "生成日期",
    "维护方",
    "上游文档",
    "标注约定",
    "唯一回答的问题",
]


TASK_CARD_SECTIONS = (
    "## 0.",
    "## 1.",
    "## 2.",
    "## 3.",
    "## 4.",
    "## 5.",
    "## 6.",
    "## 7.",
)


def _normalize_slug(value: str) -> str:
    return re.sub(r"[\s\-_：:（）()+/，,。.、]+", "", value).lower()


def check_task_card(root: Path = ROOT) -> list[str]:
    """校验 docs/状态.md 指向的当前任务卡确实刷新且与文件名一致。"""
    failures: list[str] = []
    state_path = root / "docs" / "状态.md"
    if not state_path.is_file():
        return ["缺失状态文档，无法校验当前阶段任务卡"]
    state_text = state_path.read_text(encoding="utf-8", errors="replace")
    match = re.search(r"^\|\s*当前阶段任务卡\s*\|\s*`([^`]+)`", state_text, re.M)
    if not match:
        # 收尾后暂无当前阶段任务卡时，状态表以「—」显式登记
        if re.search(r"^\|\s*当前阶段任务卡\s*\|\s*—", state_text, re.M):
            return []
        return ["状态.md 缺少「当前阶段任务卡」路径"]
    rel = match.group(1)
    card_path = root / rel
    if not card_path.is_file():
        return [f"当前阶段任务卡不存在: {rel}"]
    card_text = card_path.read_text(encoding="utf-8", errors="replace")
    title = re.search(r"^#\s+阶段\s+(\d+)\s+任务卡[：:]\s*(.+?)\s*$", card_text, re.M)
    if not title:
        failures.append(f"当前阶段任务卡标题格式错误: {rel}")
        return failures
    stage, title_text = title.group(1), title.group(2)
    file_match = re.search(r"任务卡-阶段(\d+)-(.+)\.md$", card_path.name)
    if not file_match:
        failures.append(f"当前阶段任务卡文件名格式错误: {card_path.name}")
    else:
        if file_match.group(1) != stage:
            failures.append(
                f"当前阶段任务卡阶段号不一致: {card_path.name} 标题阶段 {stage}"
            )
        slug = _normalize_slug(file_match.group(2))
        if slug not in _normalize_slug(title_text):
            failures.append(
                f"当前阶段任务卡标题与文件名不一致: {rel} -> {title_text!r}"
            )
    for marker in TASK_CARD_SECTIONS:
        if marker not in card_text:
            failures.append(f"当前阶段任务卡缺少章节 {marker}: {rel}")
    return failures


def main() -> int:
    failures = []

    failures.extend(check_task_card())

    for rel in REQUIRED_PATHS:
        if not (ROOT / rel).exists():
            failures.append(f"缺失路径: {rel}")

    local_inputs_checked = not os.environ.get("CI")
    if local_inputs_checked:
        for rel in LOCAL_INPUT_PATHS:
            if not (ROOT / rel).exists():
                failures.append(f"缺失本地输入件: {rel}")

    for rel in HEADER_DOCS:
        path = ROOT / rel
        if not path.is_file():
            continue  # 缺失已由 REQUIRED_PATHS 报告
        text = path.read_text(encoding="utf-8", errors="replace")
        fields = []
        for line in text.splitlines()[:15]:
            if not line.startswith("> "):
                continue
            fields.extend(
                field.removeprefix("本文档")
                for field in re.findall(r"\*\*([^*]+)\*\*", line)
            )
        missing = [marker for marker in HEADER_MARKERS if marker not in fields]
        if missing:
            failures.append(f"文档头缺要素: {rel} -> {', '.join(missing)}")

    if failures:
        print("启动包文档校验：未通过")
        for f in failures:
            print(f"  - {f}")
        print(f"共 {len(failures)} 项差距")
        return 1

    checked_paths = len(REQUIRED_PATHS) + (len(LOCAL_INPUT_PATHS) if local_inputs_checked else 0)
    print(
        f"启动包文档校验：通过\n"
        f"  路径 {checked_paths} 项齐全\n"
        f"  文档头八要素 {len(HEADER_DOCS)} 份齐全\n"
        f"  当前阶段任务卡与状态一致"
    )
    if not local_inputs_checked:
        print("  CI 模式：已跳过未入库的负责人输入件")
    return 0


if __name__ == "__main__":
    sys.exit(main())
