#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Parse gitea-workspace-map.yaml mappings to JSON (stdlib only)."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path


def parse_mappings(text: str) -> list[dict]:
    items: list[dict] = []
    current: dict | None = None
    in_mappings = False

    for raw in text.splitlines():
        line = raw.rstrip()
        if re.match(r"^mappings\s*:", line):
            in_mappings = True
            continue
        if not in_mappings:
            continue
        if re.match(r"^[A-Za-z0-9_]+\s*:", line) and not line.startswith(" "):
            # top-level key after mappings block
            break

        m_tag = re.match(r'^\s*-\s*tag:\s*"(.*)"\s*$', line) or re.match(
            r"^\s*-\s*tag:\s*'(.*)'\s*$", line
        ) or re.match(r"^\s*-\s*tag:\s*(.+?)\s*$", line)
        if m_tag:
            if current:
                items.append(current)
            current = {"tag": m_tag.group(1).strip().strip("\"'"), "repo": "", "workspace": "", "branch": "", "notes": ""}
            continue

        if current is None:
            continue

        m_kv = re.match(r'^\s+(repo|workspace|branch|notes):\s*"(.*)"\s*$', line) or re.match(
            r"^\s+(repo|workspace|branch|notes):\s*'(.*)'\s*$", line
        ) or re.match(r"^\s+(repo|workspace|branch|notes):\s*(.*?)\s*$", line)
        if m_kv:
            key, val = m_kv.group(1), m_kv.group(2)
            current[key] = val.strip().strip("\"'")

    if current:
        items.append(current)

    # drop empty tag/workspace
    out = []
    for it in items:
        if not it.get("tag") or not it.get("workspace"):
            continue
        out.append(it)
    return out


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: parse_map.py <map.yaml> [out.json]", file=sys.stderr)
        return 2
    path = Path(sys.argv[1])
    data = parse_mappings(path.read_text(encoding="utf-8"))
    payload = json.dumps(data, ensure_ascii=False)
    if len(sys.argv) >= 3:
        Path(sys.argv[2]).write_text(payload, encoding="utf-8")
    else:
        # Windows 控制台重定向时 ensure_ascii 更稳；文件输出用上面分支
        sys.stdout.reconfigure(encoding="utf-8") if hasattr(sys.stdout, "reconfigure") else None
        sys.stdout.write(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
