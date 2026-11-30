#!/usr/bin/env python3
"""SDS 機械檢查（審查流程 L2）：只檢查能用規則判斷的項目，內容是否正確交給 AI 與人工審查。

用法：
  python scripts/check_sds.py           # 草稿模式：待填標記只列為警告
  python scripts/check_sds.py --final   # 定版模式：待填標記也算錯誤

檢查項目：
  需求對應  SRS 每條有效 FR 都有負責元件；引用的需求編號存在；元件 YAML 與 3.x.6 表格一致
  章節      元件檔有 3.x.1～3.x.6；沒有空白章節（不適用要寫「N/A：理由」）
  設計決策  至少 3 個 DD、1 個 HO；每個 DD 都有第 5 章原則與取捨；引用的 SAD D-xx 存在
  術語      CONTEXT.md 中 _Avoid_ 列出的說法（警告）
  圖        原始檔格式、版面引擎、是否登記；本文引用的圖檔存在
  連結      Markdown 相對連結指向的檔案存在
  待填      【待填】【待確認】【待鎖定】的數量

有錯誤時結束代碼為 1。本腳本只讀取檔案。
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
SDS_DIR = DOCS / "SDS"
SDS_INDEX = DOCS / "SDS.md"
SRS = DOCS / "SRS.md"
SAD_OVERVIEW = DOCS / "SAD" / "00_系統架構與模組分工.md"
GLOSSARY = ROOT / "CONTEXT.md"
DIAGRAMS = DOCS / "diagrams"
DECISIONS = SDS_DIR / "02_設計決策與理由.md"
APPENDIX = SDS_DIR / "06_附錄.md"
LINKED_DOCS = [
    ROOT / "README.md", ROOT / "REVIEW.md", ROOT / "AGENTS.md", ROOT / "CLAUDE.md",
    SDS_INDEX, DOCS / "SDS_工作追蹤.md", DOCS / "SDS_撰寫流程.md", DIAGRAMS / "README.md",
]

PLACEHOLDERS = ("【待填】", "【待確認】", "【待鎖定】")
PRINCIPLES = (
    "資訊隱藏", "內聚", "耦合", "SOLID", "SRP", "OCP", "LSP", "ISP", "DIP",
    "Law of Demeter", "迪米特", "組合優於繼承", "deep module", "Deep module", "YAGNI", "KISS",
)
MIN_DECISIONS = 3
# Avoid 項目若是一句語境說明（例如「用『商品』同時指…」），不做機械比對
CONTEXT_PREFIXES = ("用", "把", "與", "以", "或", "在")
CONTEXT_WORDS = ("稱為", "當作", "混用", "寫成", "代稱", "解讀", "視為", "取代", "單獨寫", "作為", "同時指", "只用於", "語境")

COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*\S)\s*$")
REQ_RE = re.compile(r"(?<![A-Za-z0-9])((?:FR|NFR|EI|MNT|CAP|DR)-\d{3})(?!\d)")
REQ_HEADING_RE = re.compile(r"^#{2,6}\s+((?:FR|NFR|EI|MNT|CAP|DR)-\d{3})(?!\d)(.*)$", re.M)
SAD_DECISION_RE = re.compile(r"(?<![A-Za-z0-9-])(D-\d{2})(?!\d)")
LINK_RE = re.compile(r"(!?)\[([^\]]*)\]\(([^)\s]+)\)")
FENCE_RE = re.compile(r"^```")


@dataclass
class Report:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def error(self, group: str, message: str) -> None:
        self.errors.append(f"[錯誤] {group}：{message}")

    def warn(self, group: str, message: str) -> None:
        self.warnings.append(f"[警告] {group}：{message}")


# ---------- 共用 ----------

def read(path: Path) -> str:
    return path.read_text(encoding="utf-8") if path.exists() else ""


def rel(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return path.as_posix()


def strip_comments(text: str) -> str:
    """移除 HTML 註解，保留換行，讓行號不變。"""
    return COMMENT_RE.sub(lambda m: "\n" * m.group(0).count("\n"), text)


def line_of(text: str, index: int) -> int:
    return text.count("\n", 0, index) + 1


def outside_fences(text: str) -> str:
    """把程式碼區塊與行內程式碼換成空白，保留行號；寫在程式碼裡的範例語法不當成連結。"""
    lines, in_fence = [], False
    for line in text.splitlines():
        if FENCE_RE.match(line.strip()):
            in_fence = not in_fence
            lines.append("")
        else:
            lines.append("" if in_fence else re.sub(r"`[^`]*`", lambda m: " " * len(m.group(0)), line))
    return "\n".join(lines)


def sds_files() -> list[Path]:
    return sorted(SDS_DIR.glob("*.md"))


def components() -> list[tuple[int, str, Path]]:
    found = []
    for path in sorted(SDS_DIR.glob("03-*.md")):
        number = re.match(r"03-(\d+)_", path.name)
        name = re.search(r"^元件:\s*(\S+)", read(path), re.M)
        if number and name:
            found.append((int(number.group(1)), name.group(1), path))
    return found


def table_rows(text: str, heading_prefix: str) -> list[list[str]]:
    rows, in_section = [], False
    for line in text.splitlines():
        if line.startswith("#"):
            if in_section:
                break
            in_section = line.strip().startswith(heading_prefix)
            continue
        if in_section and line.startswith("|"):
            rows.append([c.strip() for c in line.strip().strip("|").split("|")])
        elif in_section and rows:
            break
    return rows[2:]


# ---------- 需求對應 ----------

def srs_requirements() -> tuple[set[str], set[str]]:
    """回傳（所有需求編號, 有效的 FR 編號）。標題含「已廢止」者不算有效。"""
    all_ids, active_fr = set(), set()
    for match in REQ_HEADING_RE.finditer(read(SRS)):
        req, title = match.group(1), match.group(2)
        all_ids.add(req)
        if req.startswith("FR-") and "已廢止" not in title:
            active_fr.add(req)
    return all_ids, active_fr


def check_requirements(report: Report) -> None:
    all_ids, active_fr = srs_requirements()
    if not all_ids:
        report.error("需求對應", f"讀不到 {rel(SRS)} 的需求標題")
        return
    abolished = {r for r in all_ids if r.startswith("FR-")} - active_fr
    covered: set[str] = set()

    for number, name, path in components():
        text = read(path)
        yaml = re.search(r"^對應需求:\s*\[([^\]]*)\]", text, re.M)
        declared = set(REQ_RE.findall(yaml.group(1))) if yaml else set()
        if not declared:
            report.error("需求對應", f"{rel(path)} 的 YAML 沒有「對應需求」")
        covered |= declared

        table = {
            REQ_RE.match(row[0]).group(1)
            for row in table_rows(text, f"## 3.{number}.6")
            if row and REQ_RE.match(row[0])
        }
        if declared and table != declared:
            missing = sorted(declared - table)
            extra = sorted(table - declared)
            detail = "；".join(filter(None, [
                f"表格缺 {'、'.join(missing)}" if missing else "",
                f"YAML 沒有 {'、'.join(extra)}" if extra else "",
            ]))
            report.error("需求對應", f"{rel(path)} 的 3.{number}.6 表格與 YAML 不一致（{detail}）")

        for row in table_rows(text, f"## 3.{number}.6"):
            if len(row) >= 3 and not row[2]:
                report.error("需求對應", f"{rel(path)} 3.{number}.6 的 {row[0]} 沒有寫驗證方式")

    for req in sorted(active_fr - covered):
        report.error("需求對應", f"SRS {req} 沒有任何元件負責")
    for req in sorted(covered & abolished):
        report.error("需求對應", f"{req} 已廢止，不應列為元件需求")

    for path in sds_files():
        body = strip_comments(read(path))
        for match in REQ_RE.finditer(body):
            if match.group(1) not in all_ids and not match.group(1).startswith(("CAP-", "DR-")):
                report.error("需求對應", f"{rel(path)}:{line_of(body, match.start())} 引用的 {match.group(1)} 不在 SRS 中")


# ---------- 章節 ----------

def check_sections(report: Report) -> None:
    for number, name, path in components():
        text = read(path)
        for sub in range(1, 7):
            if not re.search(rf"^## 3\.{number}\.{sub}\s", text, re.M):
                report.error("章節", f"{rel(path)} 缺少「3.{number}.{sub}」")

    for path in sds_files():
        lines = strip_comments(read(path)).splitlines()
        headings = [(i, len(m.group(1)), m.group(2)) for i, l in enumerate(outside_fences_lines(lines)) if (m := HEADING_RE.match(l))]
        for pos, (start, level, title) in enumerate(headings):
            nxt = headings[pos + 1] if pos + 1 < len(headings) else None
            end = nxt[0] if nxt else len(lines)
            body = "\n".join(lines[start + 1:end]).strip()
            has_children = nxt is not None and nxt[1] > level
            if not body and not has_children and level > 1:
                report.error("章節", f"{rel(path)}:{start + 1}「{title}」是空白章節，請寫內容或「N/A：理由」")


def outside_fences_lines(lines: list[str]) -> list[str]:
    return outside_fences("\n".join(lines)).splitlines()


# ---------- 設計決策 ----------

def sad_decisions() -> set[str]:
    rows = table_rows(read(SAD_OVERVIEW), "## 設計決策摘要")
    return {row[0] for row in rows if row and SAD_DECISION_RE.fullmatch(row[0])}


def check_decisions(report: Report) -> None:
    rows = table_rows(read(DECISIONS), "## 決策總表")
    dd = [r for r in rows if re.match(r"DD-\d+", r[0])]
    ho = [r for r in rows if re.match(r"HO-\d+", r[0])]
    if len(dd) < MIN_DECISIONS:
        report.error("設計決策", f"決策總表只有 {len(dd)} 個 DD，至少需要 {MIN_DECISIONS} 個")
    if not ho:
        report.error("設計決策", "決策總表沒有 HO（保留給人類決定的決策）")
    ids = [r[0] for r in dd + ho]
    for dup in sorted({i for i in ids if ids.count(i) > 1}):
        report.error("設計決策", f"編號 {dup} 重複")
    for row in dd:
        if len(row) < 4:
            report.error("設計決策", f"{row[0]} 欄位不足")
            continue
        if not any(p in row[2] for p in PRINCIPLES):
            report.error("設計決策", f"{row[0]} 的原則「{row[2]}」不在第 5 章清單中")
        if not row[3] or "【待填】" in row[3]:
            report.error("設計決策", f"{row[0]} 沒有寫取捨")

    known = sad_decisions()
    if known:
        for path in sds_files():
            body = strip_comments(read(path))
            for match in SAD_DECISION_RE.finditer(body):
                if match.group(1) not in known:
                    report.error("設計決策", f"{rel(path)}:{line_of(body, match.start())} 引用的 SAD {match.group(1)} 不存在")


# ---------- 術語 ----------

def glossary_terms() -> tuple[list[tuple[str, str]], list[str]]:
    """回傳（[(應避免的說法, 正確詞條)], 允許的詞語）。帶有語境說明的 Avoid 項目不做機械比對。"""
    avoid: list[tuple[str, str]] = []
    allowed: list[str] = []
    current = ""
    for line in read(GLOSSARY).splitlines():
        if line.startswith("**"):
            bold = re.findall(r"\*\*([^*]+)\*\*", line)
            current = "／".join(bold)
            allowed += bold
            continue
        if line.startswith("_Avoid_"):
            body = line.split("：", 1)[-1]
            for clause in body.split("；"):
                if "只用於" in clause or "寫成" in clause:
                    allowed += re.findall(r"「([^」]+)」", clause)
                for item in re.split(r"[、，]", clause):
                    term = item.strip().strip("。").strip("`").strip()
                    contextual = term.startswith(CONTEXT_PREFIXES) or any(w in term for w in CONTEXT_WORDS)
                    if term and "「" not in item and not contextual:
                        avoid.append((term, current))
        else:
            allowed += re.findall(r"「([^」]+)」", line)
    return avoid, allowed


def check_terms(report: Report) -> None:
    avoid_pairs, allowed = glossary_terms()
    avoid: dict[str, list[str]] = {}
    for term, correct in avoid_pairs:
        avoid.setdefault(term, []).append(correct)
    # 較長的 Avoid 說法已經回報時，不再重複回報其中較短的說法（例如「訂單總額」與「總額」）
    allowed = allowed + list(avoid)
    for path in sds_files():
        body = strip_comments(read(path))
        for mark in PLACEHOLDERS:
            body = body.replace(mark, " " * len(mark))
        for term, entries in avoid.items():
            correct = "」或「".join(dict.fromkeys(entries))
            protected = [
                (m.start(), m.end())
                for phrase in allowed if term in phrase and phrase != term
                for m in re.finditer(re.escape(phrase), body)
            ]
            for match in re.finditer(re.escape(term), body):
                if any(s <= match.start() and match.end() <= e for s, e in protected):
                    continue
                report.warn("術語", f"{rel(path)}:{line_of(body, match.start())}「{term}」→ 依 CONTEXT.md「{correct}」")


# ---------- 圖 ----------

def registered_diagrams() -> set[str]:
    text = read(SDS_INDEX) + "\n" + read(APPENDIX)
    names = set(re.findall(r"docs/diagrams/([\w.-]+\.(?:puml|mmd))", text))
    names |= {f"sds-3-{n}-{name.lower()}-class.mmd" for n, name, _ in components()}
    names.add("architecture-modules.mmd")
    return names


def check_diagrams(report: Report) -> None:
    registered = registered_diagrams()
    for path in sorted(DIAGRAMS.glob("*")):
        if path.name == "README.md" or path.is_dir():
            continue
        text = read(path)
        if path.suffix not in (".puml", ".mmd"):
            report.error("圖", f"{rel(path)} 不是 .puml 或 .mmd")
            continue
        if path.name not in registered:
            report.warn("圖", f"{rel(path)} 沒有登記在 SDS 索引〈圖檔規劃〉或附錄 C")
        if path.suffix == ".puml":
            if "@startuml" not in text or "@enduml" not in text:
                report.error("圖", f"{rel(path)} 缺少 @startuml 或 @enduml")
            if not re.search(r"^\s*title\s+\S", text, re.M):
                report.warn("圖", f"{rel(path)} 沒有 title")
            box_diagram = re.search(r"^\s*(class|interface|component|package|enum)\s", text, re.M)
            if box_diagram and not re.search(r"^!pragma layout (elk|smetana)", text, re.M):
                report.error("圖", f"{rel(path)} 沒有 !pragma layout elk（團隊不使用 Graphviz，否則無法產生圖片）")
            if "skinparam monochrome true" not in text:
                report.warn("圖", f"{rel(path)} 沒有 skinparam monochrome true")
        else:
            frontmatter = re.match(r"^---\n(.*?)\n---\n(.*)$", text.replace("\r\n", "\n"), re.S)
            header, body = (frontmatter.group(1), frontmatter.group(2)) if frontmatter else ("", text)
            if not any(l.strip() and not l.strip().startswith("%%") for l in body.splitlines()):
                report.error("圖", f"{rel(path)} 沒有內容")
            if not re.search(r"^title:\s*\S", header, re.M):
                report.warn("圖", f"{rel(path)} 的檔頭沒有 title")
            if not re.search(r"curve:\s*step", header) or not re.search(r"markdownAutoWrap:\s*false", header):
                report.warn("圖", f"{rel(path)} 沒有使用標準檔頭（curve: step、markdownAutoWrap: false），見 docs/diagrams/README.md")

    for path in sds_files():
        body = outside_fences(strip_comments(read(path)))
        for match in LINK_RE.finditer(body):
            if match.group(1) != "!":
                continue
            where = f"{rel(path)}:{line_of(body, match.start())}"
            target = (path.parent / match.group(3)).resolve()
            if target.suffix in (".mmd", ".puml"):
                report.error("圖", f"{where} 用圖片語法引用原始檔，GitHub 會顯示成破圖；請改成獨立一行的連結 [圖名]({match.group(3)})")
            elif not target.exists():
                report.error("圖", f"{where} 引用的圖 {match.group(3)} 不存在")


# ---------- 連結 ----------

def check_links(report: Report) -> None:
    for path in LINKED_DOCS + sds_files():
        if not path.exists():
            continue
        body = outside_fences(read(path))
        for match in LINK_RE.finditer(body):
            target = match.group(3)
            if re.match(r"^[a-z][a-z0-9+.-]*:", target, re.I) or target.startswith("#"):
                continue
            file_part = target.split("#", 1)[0]
            if file_part and not (path.parent / file_part).exists():
                report.error("連結", f"{rel(path)}:{line_of(body, match.start())} 連結 {target} 指向不存在的檔案")


# ---------- 待填 ----------

def check_placeholders(report: Report, final: bool) -> None:
    total = 0
    for path in sds_files():
        body = strip_comments(read(path))
        count = sum(body.count(mark) for mark in PLACEHOLDERS)
        total += count
        if count and final:
            report.error("待填", f"{rel(path)} 還有 {count} 處待填／待確認／待鎖定")
    if total and not final:
        report.warn("待填", f"SDS 本文共 {total} 處待填／待確認／待鎖定（定版前需清除，可用 --final 檢查）")


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="SDS 機械檢查（L2）")
    parser.add_argument("--final", action="store_true", help="定版模式：待填標記也算錯誤")
    args = parser.parse_args()

    report = Report()
    check_requirements(report)
    check_sections(report)
    check_decisions(report)
    check_terms(report)
    check_diagrams(report)
    check_links(report)
    check_placeholders(report, args.final)

    mode = "定版模式" if args.final else "草稿模式"
    print(f"# SDS 機械檢查（{mode}）：錯誤 {len(report.errors)}、警告 {len(report.warnings)}\n")
    for line in report.errors + report.warnings:
        print(f"- {line}")
    if not report.errors and not report.warnings:
        print("- 全部通過")
    sys.exit(1 if report.errors else 0)


if __name__ == "__main__":
    main()
