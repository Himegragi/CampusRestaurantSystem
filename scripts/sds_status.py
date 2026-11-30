#!/usr/bin/env python3
"""依 repo 內容檢查 SDS 實際進度，並與 docs/SDS_工作追蹤.md 的「狀態」欄對照。

用法：
  python scripts/sds_status.py           # 印出需要更新的狀態、下一步可以做的項目、全部進度
  python scripts/sds_status.py --strict  # 追蹤表標 ✅ 但檢查未通過時，結束代碼為 1

本腳本只讀取檔案，不修改任何內容。標 👤 的項目由人決定，腳本只提供證據。
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterator

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
SDS_DIR = DOCS / "SDS"
SDS_INDEX = DOCS / "SDS.md"
TRACKER = DOCS / "SDS_工作追蹤.md"
SRS = DOCS / "SRS.md"
DIAGRAMS = DOCS / "diagrams"
RUNS = ROOT / "review" / "runs"
COVER = SDS_DIR / "00_封面與簡介.md"
DECISIONS = SDS_DIR / "02_設計決策與理由.md"
APPENDIX = SDS_DIR / "06_附錄.md"
CHECK_SCRIPT = ROOT / "scripts" / "check_sds.py"
ARCHITECTURE_DIAGRAM = DIAGRAMS / "architecture-modules.puml"

TOOL_OUTPUTS = ("claude.md", "codex.md", "antigravity.md")
PLACEHOLDERS = ("【待填】", "【待確認】", "【待鎖定】")
FRONT_CHAPTERS = ("00_", "01_", "04_", "05_")
FIRST_REVIEW_COMPONENTS = ("Resources", "Orders")
FINAL_TAG = "sds-v1.0"
MIN_DECISIONS, MIN_ACCEPTED, MIN_REJECTED = 8, 2, 2

STATUS_MARKS = {"✅": "done", "🟡": "draft", "⬜": "todo"}
STATUS_LABELS = {"done": "✅", "draft": "🟡", "todo": "⬜", "unknown": "？"}
ID_RE = re.compile(r"^([A-Z]\d+)(?!\d)")
DEP_RE = re.compile(r"([A-Z])(\d+)(?:\s*[～~]\s*\1?(\d+))?")
LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]*\)")
COMMENT_RE = re.compile(r"<!--.*?-->", re.S)

Result = tuple[bool | None, str]  # (True 通過／False 未通過／None 需人工判斷, 說明)


@dataclass
class Item:
    id: str
    work: str
    deps: list[str]
    status: str
    human: bool
    critical: bool


# ---------- 讀檔與共用工具 ----------

def read(path: Path) -> str:
    return path.read_text(encoding="utf-8") if path.exists() else ""


def rel(path: Path) -> str:
    return path.relative_to(ROOT).as_posix()


def plain(text: str) -> str:
    return LINK_RE.sub(r"\1", text).strip()


def git(*args: str) -> str | None:
    try:
        result = subprocess.run(
            ["git", "-c", "core.quotepath=off", "-C", str(ROOT), *args],
            capture_output=True, text=True, encoding="utf-8", check=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return None
    return result.stdout.strip()


def table_cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def section_table(text: str, heading: str) -> list[list[str]]:
    """回傳以 heading 開頭的標題下，第一個表格的資料列（不含表頭與分隔線）。"""
    rows: list[list[str]] = []
    in_section = False
    for line in text.splitlines():
        if line.startswith("#"):
            if in_section:
                break
            in_section = line.strip().startswith(heading)
            continue
        if in_section and line.startswith("|"):
            rows.append(table_cells(line))
        elif in_section and rows:
            break
    return rows[2:]


def placeholder_count(paths: list[Path]) -> int:
    total = 0
    for path in paths:
        body = COMMENT_RE.sub("", read(path))
        total += sum(body.count(mark) for mark in PLACEHOLDERS)
    return total


def components() -> Iterator[tuple[int, str, Path]]:
    for path in sorted(SDS_DIR.glob("03-*.md")):
        number = re.match(r"03-(\d+)_", path.name)
        name = re.search(r"^元件:\s*(\S+)", read(path), re.M)
        if number and name:
            yield int(number.group(1)), name.group(1), path


def class_diagram(number: int, name: str) -> Path:
    return DIAGRAMS / f"sds-3-{number}-{name.lower()}-class.puml"


def component_path(name: str) -> Path | None:
    return next((path for _, n, path in components() if n == name), None)


def review_runs(target: Path, kind: str) -> list[Path]:
    if not RUNS.exists():
        return []
    return [d for d in RUNS.iterdir() if d.is_dir() and target.stem in d.name and f"_{kind}" in d.name]


def missing_files(paths: list[Path]) -> Result:
    missing = [rel(p) for p in paths if not p.exists()]
    if not paths:
        return None, "沒有可檢查的檔案"
    if missing:
        return False, f"缺 {len(missing)}/{len(paths)} 個：{'、'.join(Path(m).name for m in missing[:4])}{'…' if len(missing) > 4 else ''}"
    return True, f"{len(paths)} 個檔案都在"


# ---------- 各項檢查 ----------

def check_p1() -> Result:
    ok = git("cat-file", "-e", "main:docs/SDS.md") is not None
    return ok, "main 已有 SDS 檔案" if ok else "main 上還沒有 docs/SDS.md"


def check_p2() -> Result:
    rows = section_table(read(SDS_INDEX), "## 章節與分工")
    if not rows:
        return None, "找不到〈章節與分工〉表格"
    missing = [r for r in rows if len(r) > 3 and "【待填】" in r[3]]
    return not missing, f"{len(missing)}/{len(rows)} 列未填負責人" if missing else "負責人都已填寫"


def check_p4() -> Result:
    revisions = [int(n) for n in re.findall(r"^\|\s*v[\d.]+\s*修訂\s*(\d+)\s*\|", read(SRS), re.M)]
    if not revisions:
        return None, "找不到 SRS 修訂紀錄"
    latest = max(revisions)
    r2 = next((line for line in read(COVER).splitlines() if "[R2]" in line), "")
    ok = f"修訂 {latest}" in r2
    return ok, f"SRS 最新為修訂 {latest}，封面 R2 {'一致' if ok else '尚未更新'}"


def check_d1() -> Result:
    body = COMMENT_RE.sub("", read(DECISIONS))
    candidates, todo = body.count("（候選）"), body.count("【待填】")
    return candidates == 0 and todo == 0, f"「（候選）」{candidates} 處、【待填】{todo} 處"


def check_g1() -> Result:
    found = [(n, name) for n, name, _ in components() if name == "Resources"]
    if not found:
        return None, "找不到 Resources 元件檔"
    diagram = class_diagram(*found[0])
    if not diagram.exists():
        return False, f"缺 {diagram.name}"
    pending = read(diagram).count("待確認")
    return None, f"圖檔存在，仍有 {pending} 處「待確認」" if pending else "圖檔存在，沒有「待確認」"


def check_g2() -> Result:
    found = [(n, name) for n, name, _ in components() if name == "Orders"]
    return missing_files([class_diagram(*found[0])]) if found else (None, "找不到 Orders 元件檔")


def check_g3() -> Result:
    return missing_files([
        class_diagram(n, name) for n, name, _ in components() if name not in FIRST_REVIEW_COMPONENTS
    ])


def check_g4() -> Result:
    rows = section_table(read(SDS_INDEX), "## 圖檔規劃")
    paths = [
        ROOT / match
        for row in rows
        for match in re.findall(r"`(docs/diagrams/[^`<>]+\.mmd)`", " ".join(row))
    ]
    return missing_files(paths)


def check_g5() -> Result:
    return missing_files([ARCHITECTURE_DIAGRAM])


def check_w1() -> Result:
    paths = [p for _, _, p in components()]
    count = placeholder_count(paths)
    return count == 0, f"9 個元件檔共剩 {count} 處待填／待確認／待鎖定"


def check_w2() -> Result:
    paths = [p for p in SDS_DIR.glob("*.md") if p.name.startswith(FRONT_CHAPTERS)]
    count = placeholder_count(paths)
    return count == 0, f"第 1、2、4、5 章共剩 {count} 處"


def check_r1() -> Result:
    notes, ok = [], True
    for name in FIRST_REVIEW_COMPONENTS:
        path = component_path(name)
        tools = sorted({
            out.removesuffix(".md")
            for run in (review_runs(path, "design") if path else [])
            for out in TOOL_OUTPUTS
            if (run / out).exists()
        })
        ok &= bool(tools)
        notes.append(f"{name}：{'、'.join(tools) or '無'}")
    return ok, "；".join(notes)


def check_r2() -> Result:
    rows = [r for r in section_table(read(APPENDIX), "## 附錄 A") if re.match(r"P\d+", r[0])]
    decided = [r for r in rows if len(r) > 3 and ("接受" in r[3]) != ("拒絕" in r[3])]
    accepted = sum("接受" in r[3] for r in decided)
    rejected = len(decided) - accepted
    incomplete = sum("【待填】" in " ".join(r) for r in rows)
    ok = len(decided) >= MIN_DECISIONS and accepted >= MIN_ACCEPTED and rejected >= MIN_REJECTED and not incomplete
    return ok, f"已決定 {len(decided)} 則（接受 {accepted}、拒絕 {rejected}），未填完 {incomplete} 列"


def check_r5() -> Result:
    return missing_files([CHECK_SCRIPT])


def check_r6() -> Result:
    items = list(components())
    reviewed = [name for _, name, p in items if any((r / "merged.md").exists() for r in review_runs(p, "consistency"))]
    return len(reviewed) == len(items) and bool(items), f"{len(reviewed)}/{len(items)} 個元件有 merged.md"


def check_f1() -> Result:
    count = placeholder_count(sorted(SDS_DIR.glob("*.md")))
    return count == 0, f"SDS 本文共剩 {count} 處待填／待確認／待鎖定"


def check_f3() -> Result:
    ok = bool(git("tag", "-l", FINAL_TAG))
    return ok, f"已有 tag {FINAL_TAG}" if ok else f"還沒有 tag {FINAL_TAG}"


CHECKS: dict[str, Callable[[], Result]] = {
    "P1": check_p1, "P2": check_p2, "P4": check_p4,
    "D1": check_d1,
    "G1": check_g1, "G2": check_g2, "G3": check_g3, "G4": check_g4, "G5": check_g5,
    "W1": check_w1, "W2": check_w2,
    "R1": check_r1, "R2": check_r2, "R5": check_r5, "R6": check_r6,
    "F1": check_f1, "F3": check_f3,
}


# ---------- 追蹤表 ----------

def parse_deps(cell: str) -> list[str]:
    deps: list[str] = []
    for match in DEP_RE.finditer(cell):
        prefix, start, end = match.group(1), int(match.group(2)), match.group(3)
        deps += [f"{prefix}{n}" for n in range(start, int(end) + 1)] if end else [f"{prefix}{start}"]
    return deps


def parse_tracker() -> list[Item]:
    items: list[Item] = []
    for line in read(TRACKER).splitlines():
        if not line.startswith("|"):
            continue
        cells = table_cells(line)
        match = ID_RE.match(cells[0]) if len(cells) >= 4 else None
        if not match:
            continue
        status = next((value for mark, value in STATUS_MARKS.items() if mark in cells[3]), "unknown")
        items.append(Item(match.group(1), plain(cells[1]), parse_deps(cells[2]), status, "👤" in cells[0], "★" in cells[0]))
    return items


def shorten(text: str, width: int = 28) -> str:
    return text if len(text) <= width else text[: width - 1] + "…"


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="檢查 SDS 實際進度並與工作追蹤表對照")
    parser.add_argument("--strict", action="store_true", help="追蹤表標 ✅ 但檢查未通過時，結束代碼為 1")
    args = parser.parse_args()

    if not TRACKER.exists():
        print(f"錯誤：找不到 {rel(TRACKER)}", file=sys.stderr)
        sys.exit(1)

    items = parse_tracker()
    results = {item.id: (CHECKS[item.id]() if item.id in CHECKS else (None, "需人工判斷")) for item in items}
    done = {
        item.id for item in items
        if item.status == "done" or (results[item.id][0] is True and not item.human)
    }

    updates, contradictions = [], []
    for item in items:
        state, detail = results[item.id]
        if state is True and item.status != "done":
            action = "請由人確認後改為 ✅" if item.human else "可改為 ✅"
            updates.append(f"- {item.id} {shorten(item.work)}：檢查通過（{detail}），{action}")
        elif state is False and item.status == "done":
            contradictions.append(f"- {item.id} {shorten(item.work)}：追蹤表標 ✅，但檢查未通過（{detail}）")

    ready = [
        item for item in items
        if item.id not in done and all(dep in done for dep in item.deps)
    ]

    branch, commit = git("branch", "--show-current"), git("rev-parse", "--short", "HEAD")
    print(f"# SDS 進度檢查（{branch or '?'} @ {commit or '?'}）\n")
    print("## 追蹤表與實際狀況不符")
    print("\n".join(contradictions + updates) if contradictions or updates else "- 沒有")
    print("\n## 下一步可以做（依賴都已完成）")
    print("\n".join(
        f"- {item.id}{' ★' if item.critical else ''}{' 👤' if item.human else ''} {item.work}"
        for item in ready
    ) or "- 沒有")
    print("\n## 全部項目")
    print("| # | 工作 | 追蹤表 | 檢查 | 說明 |")
    print("| --- | --- | --- | --- | --- |")
    for item in items:
        state, detail = results[item.id]
        check = {True: "通過", False: "未通過", None: "人工"}[state]
        marks = f"{' ★' if item.critical else ''}{' 👤' if item.human else ''}"
        print(f"| {item.id}{marks} | {shorten(item.work)} | {STATUS_LABELS[item.status]} | {check} | {detail} |")

    if args.strict and contradictions:
        sys.exit(1)


if __name__ == "__main__":
    main()
