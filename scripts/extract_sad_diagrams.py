#!/usr/bin/env python3
"""依 docs/SDS.md〈圖檔規劃〉，把 SAD 文件中的 Mermaid 圖抽成 docs/diagrams/ 底下的 .mmd 檔。

用法：
  python scripts/extract_sad_diagrams.py          # 只建立還不存在的檔案
  python scripts/extract_sad_diagrams.py --force  # 覆寫已存在的檔案（會蓋掉手動修改）

〈圖檔規劃〉的「來源」欄寫成「SAD 05 圖 13」，「原始檔」欄寫成 `docs/diagrams/x.mmd`。
每個檔案加上標準檔頭（標題、直橫線、不自動換行，見 docs/diagrams/README.md）。不是 .mmd 的列會略過。
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SDS_INDEX = ROOT / "docs" / "SDS.md"
SAD_DIR = ROOT / "docs" / "SAD"
FRONTMATTER = """---
title: "{title}"
config:
  flowchart:
    curve: step
  markdownAutoWrap: false
---"""
SOURCE_RE = re.compile(r"SAD\s*(\d{2})\s*圖\s*(\d+)")
TARGET_RE = re.compile(r"`(docs/diagrams/[\w.-]+\.mmd)`")


def plan_rows() -> list[tuple[str, str, str, Path]]:
    """回傳 [(圖名, SAD 文件編號, 圖號, 目標檔)]。"""
    rows, in_section = [], False
    for line in SDS_INDEX.read_text(encoding="utf-8").splitlines():
        if line.startswith("#"):
            in_section = line.strip().startswith("## 圖檔規劃")
            continue
        if not (in_section and line.startswith("|")):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        source = SOURCE_RE.search(cells[1]) if len(cells) > 2 else None
        target = TARGET_RE.search(cells[2]) if len(cells) > 2 else None
        if source and target:
            rows.append((cells[0], source.group(1), source.group(2), ROOT / target.group(1)))
    return rows


def extract(doc_no: str, figure: str) -> tuple[Path, str]:
    matches = sorted(SAD_DIR.glob(f"{doc_no}_*.md"))
    if not matches:
        raise ValueError(f"找不到 SAD {doc_no} 的文件")
    path = matches[0]
    lines = path.read_text(encoding="utf-8").splitlines()
    heading = re.compile(rf"^#{{1,6}}\s+圖\s*{figure}(?!\d)")
    start = next((i for i, line in enumerate(lines) if heading.match(line)), None)
    if start is None:
        raise ValueError(f"{path.name} 沒有「圖 {figure}」標題")
    for i in range(start + 1, len(lines)):
        if re.match(r"^#{1,6}\s+圖\s*\d+", lines[i]):
            break
        if lines[i].strip().startswith("```mermaid"):
            end = next((j for j in range(i + 1, len(lines)) if lines[j].strip().startswith("```")), None)
            if end is None:
                raise ValueError(f"{path.name} 圖 {figure} 的 Mermaid 區塊沒有結尾")
            return path, "\n".join(lines[i + 1:end])
    raise ValueError(f"{path.name} 圖 {figure} 標題下找不到 Mermaid 區塊")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="把 SAD 的 Mermaid 圖抽成 .mmd 檔")
    parser.add_argument("--force", action="store_true", help="覆寫已存在的檔案")
    args = parser.parse_args()

    created = skipped = failed = 0
    for name, doc_no, figure, target in plan_rows():
        label = f"SAD {doc_no} 圖 {figure} → {target.relative_to(ROOT).as_posix()}"
        if target.exists() and not args.force:
            print(f"- 略過（已存在）：{label}")
            skipped += 1
            continue
        try:
            source, body = extract(doc_no, figure)
        except ValueError as error:
            print(f"- 失敗：{label}：{error}")
            failed += 1
            continue
        lines = body.rstrip().splitlines()
        first = next(i for i, line in enumerate(lines) if line.strip())
        comment = f"%% 來源：docs/SAD/{source.name}〈圖 {figure}〉；由 scripts/extract_sad_diagrams.py 抽出"
        lines.insert(first + 1, comment)
        target.parent.mkdir(parents=True, exist_ok=True)
        content = FRONTMATTER.format(title=name.replace('"', "'")) + "\n" + "\n".join(lines) + "\n"
        target.write_text(content, encoding="utf-8", newline="\n")
        print(f"- 建立：{label}")
        created += 1

    print(f"\n建立 {created}、略過 {skipped}、失敗 {failed}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
