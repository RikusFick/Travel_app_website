#!/usr/bin/env python3
"""Parse every JSON-LD block in the repo and report any that are not valid JSON."""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Opening tag may carry other attributes; the type is what identifies JSON-LD.
BLOCK_RE = re.compile(
    r"<script\b([^>]*)>(.*?)</script>",
    re.IGNORECASE | re.DOTALL,
)
TYPE_RE = re.compile(
    r"""type\s*=\s*["']application/ld\+json["']""",
    re.IGNORECASE,
)


def html_files(root: Path):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [name for name in dirnames if not name.startswith(".")]
        for name in filenames:
            if name.lower().endswith(".html"):
                yield Path(dirpath) / name


def main() -> int:
    total = 0
    bad = 0
    for path in sorted(html_files(ROOT)):
        text = path.read_text(encoding="utf-8")
        rel = path.relative_to(ROOT).as_posix()
        for attrs, body in BLOCK_RE.findall(text):
            if not TYPE_RE.search(attrs):
                continue
            total += 1
            try:
                json.loads(body)
            except json.JSONDecodeError as exc:
                bad += 1
                print(f"{rel}: {exc}")
    print(f"{total} blocks, {bad} bad")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
