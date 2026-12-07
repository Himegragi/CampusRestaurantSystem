#!/usr/bin/env python3
"""繳交前使用：把 SDS 的 Markdown 檔合併並轉成 Word（build/SDS.docx）。平常直接閱讀與撰寫 Markdown 即可。

用法：
  python scripts/build_sds_docx.py                  # 產生圖片並輸出 build/SDS.docx
  python scripts/build_sds_docx.py --dry-run        # 只組合 Markdown、列出要產生的圖並檢查工具，不呼叫外部工具
  python scripts/build_sds_docx.py --diagrams-only  # 只把 docs/diagrams/ 的所有圖產生成 PNG（檢查每張圖能否產生）
  python scripts/build_sds_docx.py --source mvp/SDS.md --appendix mvp/審查紀錄.md --appendix mvp/審查.md --out build/SDS_MVP.docx
                                                    # 轉換 MVP 版 SDS，並把審查紀錄與 prompt 附在最後（HW5 Part B）

需要的工具：
  pandoc            https://pandoc.org/installing.html（winget install JohnMacFarlane.Pandoc）
  Node.js           Mermaid 圖以 npx 執行 mermaid-cli（第一次會下載）
  Java + PlantUML   只有使用 .puml 時才需要；用 --plantuml-jar 或環境變數 PLANTUML_JAR 指定 jar 的位置

本文用獨立一行的連結引用圖的原始檔，例如 [圖 3.5-A Resources 類別圖](../diagrams/sds-3-5-resources-class.mmd)；
轉檔時這一行會換成產生的 PNG。本文內嵌的 ```mermaid 區塊（MVP 版 SDS）也會換成 PNG，圖說取自檔頭的 title。產生的圖片放在 build/，不 commit。
HTML 註解、元件檔開頭的 YAML 區塊、「> SDS 草稿」或「> SDS 定版」標示行與「> [回 …」導覽行不會出現在 Word 中。
其他文件之間的連結只保留文字；使用 --source 時，若封面有「Git repo」列，相對連結改成指向 repo main 分支的網址。
--appendix 的檔案依序接在最後，標題降一級，第一個標題前加「附錄」。
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
SDS_INDEX = DOCS / "SDS.md"
DIAGRAMS = DOCS / "diagrams"
BUILD = ROOT / "build"
BUILD_DIAGRAMS = BUILD / "diagrams"
MERMAID_CLI = "@mermaid-js/mermaid-cli@11.17.1"
PLACEHOLDERS = ("【待填】", "【待確認】", "【待鎖定】")
PAGE_BREAK = '```{=openxml}\n<w:p><w:r><w:br w:type="page"/></w:r></w:p>\n```'
PANDOC_FORMAT = "markdown-tex_math_dollars-subscript-superscript"

COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
META_BLOCK_RE = re.compile(r"^```yaml\n元件:.*?^```\n?", re.S | re.M)
# 獨立一行、指向圖原始檔的連結（或圖片語法）視為一張圖
FIGURE_RE = re.compile(r"^!?\[([^\]]+)\]\(([^)\s]+\.(?:puml|mmd))\)[ \t]*$", re.M)
LINK_RE = re.compile(r"(?<!!)\[([^\]]+)\]\(([^)\s]+)\)")
MERMAID_BLOCK_RE = re.compile(r"^```mermaid\n(.*?)^```[ \t]*$", re.S | re.M)
TITLE_RE = re.compile(r"^title:\s*(.+?)\s*$", re.M)
REPO_RE = re.compile(r"^\|\s*Git repo\s*\|\s*(https://\S+?)/?\s*\|", re.M)
HEADING_RE = re.compile(r"^(#{1,5}) ", re.M)


def fail(message: str) -> None:
    print(f"錯誤：{message}", file=sys.stderr)
    sys.exit(1)


def rel(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return path.as_posix()


def chapter_files() -> list[Path]:
    """依 SDS 索引〈章節與分工〉表格的順序。"""
    text = SDS_INDEX.read_text(encoding="utf-8")
    section = text.split("## 章節與分工", 1)[-1].split("\n## ", 1)[0]
    files = [DOCS / target for target in re.findall(r"^\|\s*\[[^\]]+\]\((\./SDS/[^)]+\.md)\)", section, re.M)]
    if not files:
        fail("在 docs/SDS.md〈章節與分工〉找不到章節檔案")
    for path in files:
        if not path.exists():
            fail(f"找不到 {rel(path)}")
    return files


def png_for(source: Path) -> Path:
    return BUILD_DIAGRAMS / f"{source.stem}.png"


def preprocess(path: Path, diagrams: dict[Path, Path], repo: str | None = None, appendix: bool = False) -> str:
    text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
    text = COMMENT_RE.sub("", text)
    text = META_BLOCK_RE.sub("", text)
    text = "\n".join(line for line in text.split("\n") if not line.startswith(("> SDS 草稿", "> SDS 定版", "> [回 ")))
    if appendix:
        text = HEADING_RE.sub(r"#\1 ", text)
        text = re.sub(r"^## ", "## 附錄 ", text, count=1, flags=re.M)

    def image(match: re.Match[str]) -> str:
        source = (path.parent / match.group(2)).resolve()
        if not source.exists():
            fail(f"{rel(path)} 引用的圖 {match.group(2)} 不存在")
        diagrams[source] = png_for(source)
        return f"![{match.group(1)}](diagrams/{png_for(source).name})"

    text = FIGURE_RE.sub(image, text)

    count = 0

    def embedded(match: re.Match[str]) -> str:
        nonlocal count
        count += 1
        source = BUILD_DIAGRAMS / f"{path.stem}-{count}.mmd"
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_text(match.group(1), encoding="utf-8", newline="\n")
        diagrams[source] = png_for(source)
        title = TITLE_RE.search(match.group(1))
        return f"![{title.group(1) if title else f'圖 {count}'}](diagrams/{png_for(source).name})"

    text = MERMAID_BLOCK_RE.sub(embedded, text)

    def link(match: re.Match[str]) -> str:
        target = match.group(2)
        if re.match(r"^[a-z]+:", target):
            return match.group(0)
        if not repo or target.startswith("#"):
            return match.group(1)
        file, _, anchor = target.partition("#")
        url = f"{repo}/blob/main/{quote(rel(path.parent / file))}" + (f"#{quote(anchor)}" if anchor else "")
        return f"[{match.group(1)}]({url})"

    text = LINK_RE.sub(link, text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def tool_status(jar: str | None) -> dict[str, str | None]:
    return {
        "pandoc": shutil.which("pandoc"),
        "java": shutil.which("java"),
        "plantuml.jar": jar if jar and Path(jar).exists() else None,
        "npx": shutil.which("npx"),
    }


def require(tools: dict[str, str | None], names: list[str]) -> None:
    hints = {
        "pandoc": "安裝 pandoc：winget install JohnMacFarlane.Pandoc",
        "java": "安裝 Java（JDK 或 JRE）",
        "plantuml.jar": "下載 PlantUML V1.2024.6 以上，用 --plantuml-jar 或環境變數 PLANTUML_JAR 指定位置",
        "npx": "安裝 Node.js",
    }
    missing = [n for n in names if not tools[n]]
    if missing:
        fail("缺少工具：\n" + "\n".join(f"  - {n}：{hints[n]}" for n in missing))


def render(source: Path, target: Path, tools: dict[str, str | None]) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if source.suffix == ".puml":
        require(tools, ["java", "plantuml.jar"])
        with source.open("rb") as stdin, target.open("wb") as stdout:
            result = subprocess.run(
                [tools["java"], "-Djava.awt.headless=true", "-jar", tools["plantuml.jar"], "-tpng", "-charset", "UTF-8", "-pipe"],
                stdin=stdin, stdout=stdout, stderr=subprocess.PIPE,
            )
    else:
        require(tools, ["npx"])
        result = subprocess.run(
            [tools["npx"], "-y", "-p", MERMAID_CLI, "mmdc", "-i", str(source), "-o", str(target), "-b", "white", "-t", "neutral", "-w", "2400"],
            stderr=subprocess.PIPE,
        )
    if result.returncode != 0:
        target.unlink(missing_ok=True)
        fail(f"{rel(source)} 產生圖片失敗：\n{result.stderr.decode('utf-8', 'replace').strip()}")
    print(f"- 產生 {rel(target)}")


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="把 SDS 轉成 Word")
    parser.add_argument("--out", type=Path, default=BUILD / "SDS.docx", help="輸出的 Word 檔（預設 build/SDS.docx）")
    parser.add_argument("--plantuml-jar", default=os.environ.get("PLANTUML_JAR"), help="plantuml.jar 的位置")
    parser.add_argument("--reference-doc", type=Path, help="Word 樣式範本（pandoc --reference-doc）")
    parser.add_argument("--dry-run", action="store_true", help="只組合 Markdown 並檢查工具，不呼叫外部工具")
    parser.add_argument("--diagrams-only", action="store_true", help="只產生 docs/diagrams/ 的所有圖")
    parser.add_argument("--source", type=Path, help="轉換單一 Markdown 檔（例如 mvp/SDS.md），不讀 docs/SDS.md 的章節表；搭配 --diagrams-only 時只產生它內嵌的圖")
    parser.add_argument("--appendix", type=Path, action="append", default=[], help="接在最後的附錄檔（可重複，依序附上）")
    args = parser.parse_args()
    tools = tool_status(args.plantuml_jar)
    source = (args.source if args.source.is_absolute() else ROOT / args.source) if args.source else None
    appendices = [p if p.is_absolute() else ROOT / p for p in args.appendix]
    for path in ([source] if source else []) + appendices:
        if not path.exists():
            fail(f"找不到 {rel(path)}")
    cover = REPO_RE.search(source.read_text(encoding="utf-8")) if source else None
    repo = cover.group(1) if cover else None

    if args.diagrams_only:
        if source:
            found: dict[Path, Path] = {}
            preprocess(source, found)
            sources = list(found)
        else:
            sources = sorted(p for p in DIAGRAMS.glob("*") if p.suffix in (".puml", ".mmd"))
        for source in sources:
            render(source, png_for(source), tools)
        print(f"\n共產生 {len(sources)} 張圖，在 {rel(BUILD_DIAGRAMS)}/")
        return

    diagrams: dict[Path, Path] = {}
    parts = [preprocess(path, diagrams, repo) for path in ([source] if source else chapter_files())]
    parts += [preprocess(path, diagrams, repo, appendix=True) for path in appendices]
    combined = f"\n\n{PAGE_BREAK}\n\n".join(parts) + "\n"
    BUILD.mkdir(exist_ok=True)
    markdown = BUILD / "SDS.md"
    markdown.write_text(combined, encoding="utf-8", newline="\n")
    remaining = sum(combined.count(mark) for mark in PLACEHOLDERS)

    print(f"已組合 {rel(markdown)}（{len(parts)} 個檔案）")
    print(f"引用的圖：{len(diagrams)} 張" + "".join(f"\n  - {rel(s)}" for s in diagrams))
    if remaining:
        print(f"注意：還有 {remaining} 處待填／待確認／待鎖定，會原樣出現在 Word 中")

    if args.dry_run:
        print("\n工具檢查：")
        for name, location in tools.items():
            print(f"  - {name}：{location or '找不到'}")
        return

    require(tools, ["pandoc"])
    for source, target in diagrams.items():
        render(source, target, tools)
    out = args.out if args.out.is_absolute() else ROOT / args.out
    out.parent.mkdir(parents=True, exist_ok=True)
    command = [
        tools["pandoc"], str(markdown), "-f", PANDOC_FORMAT, "-o", str(out),
        "--resource-path", str(BUILD), "--toc", "-M", "toc-title=目錄",
    ]
    if args.reference_doc:
        command += ["--reference-doc", str(args.reference_doc)]
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8")
    if result.returncode != 0:
        fail(f"pandoc 轉檔失敗：\n{result.stderr.strip()}")
    print(f"\n已輸出 {rel(out)}")


if __name__ == "__main__":
    main()
