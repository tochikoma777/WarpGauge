"""pytest 入口：复用零依赖校验脚本，便于 CI 与本地单测统一口径。"""

import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "check_docs.py"


def test_bootstrap_docs_complete():
    result = subprocess.run(
        [sys.executable, str(SCRIPT)],
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, (
        f"启动包文档校验失败:\n{result.stdout}\n{result.stderr}"
    )
