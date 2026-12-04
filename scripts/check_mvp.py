#!/usr/bin/env python3
"""MVP 文件的機械檢查：需求對應、連結、圖、字數上限、待填數量。

用法：
  python scripts/check_mvp.py                   # 只檢查
  python scripts/check_mvp.py --write-diagrams  # 先把 SDS 內嵌的圖寫成 mvp/diagrams/*.mmd，再檢查

檢查項目：
  需求對應  SDS 引用的需求編號都在 mvp/需求.md；每條 FR 都出現在 SDS 某個「需求對應」表
  連結      mvp/ 底下 Markdown 的相對連結指向的檔案存在
  圖        SDS 內嵌的每個 mermaid 區塊都有標準檔頭與以圖號開頭的 title；mvp/diagrams/ 的 .mmd 與內嵌的圖一致
            （HW5 要求每張圖都有 commit 的原始檔：改圖時只改 SDS，再用 --write-diagrams 產生 .mmd）
  字數      需求與 SDS 的中文字數不超過上限，不計程式碼區塊（要加內容，先刪內容）
  待填      【待填】【待確認】【待鎖定】的數量

除了 --write-diagrams，本腳本只讀取檔案；有錯誤時結束代碼為 1。
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MVP = ROOT / "mvp"
REQS = MVP / "需求.md"
SDS = MVP / "SDS.md"
DIAGRAMS = MVP / "diagrams"
BUDGETS = {REQS: 4000, SDS: 10000}  # 中文字上限，見 mvp/README.md
PLACEHOLDERS = ("【待填】", "【待確認】", "【待鎖定】")

REQ_RE = re.compile(r"(?<![A-Za-z0-9])((?:FR|NFR|DR|DC)-\d{3})(?!\d)")
LINK_RE = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")
COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*\S)\s*$", re.M)
CJK_RE = re.compile(r"[一-鿿]")
FENCE_RE = re.compile(r"^```.*?^```[ \t]*$", re.S | re.M)
MERMAID_RE = re.compile(r"^```mermaid\n(.*?)^```[ \t]*$", re.S | re.M)
FIGURE_NO_RE = re.compile(r"^title:\s*圖\s*([0-9.]+)-([A-Z])", re.M)
GENERATED_NOTE = "%% 由 mvp/SDS.md 產生，不要直接修改：改 SDS 後執行 python scripts/check_mvp.py --write-diagrams"


def read(path: Path) -> str:
    return COMMENT_RE.sub("", path.read_text(encoding="utf-8"))


def rel(path: Path) -> str:
    return path.resolve().relative_to(ROOT).as_posix()


def first_cells(text: str) -> list[str]:
    return [line.split("|")[1] for line in text.splitlines() if line.startswith("|") and line.count("|") > 2]


def sections(text: str, title_pattern: str) -> list[str]:
    """回傳標題符合 title_pattern 的小節內容（到下一個同級或更高級標題為止）。"""
    found = []
    headings = list(HEADING_RE.finditer(text))
    for i, match in enumerate(headings):
        if re.search(title_pattern, match.group(2)):
            level = len(match.group(1))
            end = next((h.start() for h in headings[i + 1:] if len(h.group(1)) <= level), len(text))
            found.append(text[match.end():end])
    return found


def diagram_files(sds: str) -> dict[str, str]:
    """SDS 內嵌的每張圖對應的 .mmd 檔名與內容；檔名取自圖號，例如圖 3.1-A → fig-3-1-a.mmd。"""
    files = {}
    for block in MERMAID_RE.findall(sds):
        number = FIGURE_NO_RE.search(block)
        header_end = block.find("\n---\n", 3)
        if not block.startswith("---") or not number or header_end < 0:
            continue
        # 說明加在圖的種類（例如 classDiagram）那一行之後
        kind_end = block.find("\n", header_end + len("\n---\n")) + 1
        content = block[:kind_end] + GENERATED_NOTE + "\n" + block[kind_end:]
        files[f"fig-{number.group(1).replace('.', '-')}-{number.group(2).lower()}.mmd"] = content
    return files


def read_diagrams() -> dict[str, str]:
    return {p.name: p.read_text(encoding="utf-8").replace("\r\n", "\n") for p in DIAGRAMS.glob("*.mmd")}


def write_diagrams(expected: dict[str, str]) -> None:
    DIAGRAMS.mkdir(exist_ok=True)
    actual = read_diagrams()
    for name in actual.keys() - expected.keys():
        (DIAGRAMS / name).unlink()
        print(f"- 刪除 mvp/diagrams/{name}")
    for name, content in expected.items():
        if actual.get(name) != content:
            (DIAGRAMS / name).write_text(content, encoding="utf-8", newline="\n")
            print(f"- 寫入 mvp/diagrams/{name}")


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="MVP 文件的機械檢查")
    parser.add_argument("--write-diagrams", action="store_true", help="先把 SDS 內嵌的圖寫成 mvp/diagrams/*.mmd")
    args = parser.parse_args()
    errors: list[str] = []
    warnings: list[str] = []

    reqs, sds = read(REQS), read(SDS)
    expected = diagram_files(sds)
    if args.write_diagrams:
        write_diagrams(expected)

    # 需求對應
    defined = {rid for cell in first_cells(reqs) for rid in REQ_RE.findall(cell)}
    for rid in sorted(set(REQ_RE.findall(sds)) - defined):
        errors.append(f"SDS 引用了 {rid}，但 mvp/需求.md 沒有這條需求")
    mapped = {rid for part in sections(sds, r"需求對應$") for cell in first_cells(part) for rid in REQ_RE.findall(cell)}
    for rid in sorted(defined - mapped):
        (errors if rid.startswith("FR-") else warnings).append(f"{rid} 沒有出現在 SDS 任何「需求對應」表")

    # 連結
    for path in sorted(MVP.rglob("*.md")):
        for target in LINK_RE.findall(read(path)):
            if re.match(r"^[a-z]+:", target) or target.startswith("#"):
                continue
            if not (path.parent / target.split("#", 1)[0]).exists():
                errors.append(f"{rel(path)}：連結 {target} 指向的檔案不存在")

    # 圖
    blocks = MERMAID_RE.findall(sds)
    for i, block in enumerate(blocks, 1):
        if not block.startswith("---") or "title:" not in block.split("---", 2)[1]:
            errors.append(f"SDS 第 {i} 個 mermaid 區塊缺少標準檔頭或 title（見 docs/diagrams/README.md）")
        elif not FIGURE_NO_RE.search(block):
            errors.append(f"SDS 第 {i} 個 mermaid 區塊的 title 沒有以圖號開頭（例如「圖 3.1-A」）")
    print(f"- SDS 內嵌的圖：{len(blocks)} 張")
    numbers = [m.groups() for b in blocks if (m := FIGURE_NO_RE.search(b))]
    if len(set(numbers)) < len(numbers):
        errors.append("SDS 有兩張圖使用同一個圖號")
    actual = read_diagrams()
    for name in sorted(expected.keys() | actual.keys()):
        if expected.get(name) != actual.get(name):
            state = "沒有對應的圖" if name not in expected else "不存在" if name not in actual else "與 SDS 內嵌的圖不一致"
            errors.append(f"mvp/diagrams/{name} {state}，請執行 python scripts/check_mvp.py --write-diagrams")

    # 字數
    for path, limit in BUDGETS.items():
        count = len(CJK_RE.findall(FENCE_RE.sub("", read(path))))
        line = f"{rel(path)}：{count} 字（上限 {limit}）"
        if count > limit:
            errors.append(f"{line}，請先刪減內容")
        else:
            print(f"- {line}")

    pending = sum(read(p).count(mark) for p in (REQS, SDS) for mark in PLACEHOLDERS)
    print(f"- 待填／待確認／待鎖定：{pending} 處")

    for message in warnings:
        print(f"警告：{message}")
    for message in errors:
        print(f"錯誤：{message}")
    print(f"\n{'有 ' + str(len(errors)) + ' 個錯誤' if errors else '沒有錯誤'}")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
