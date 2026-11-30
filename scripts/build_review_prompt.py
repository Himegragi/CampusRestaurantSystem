#!/usr/bin/env python3
"""組出 SDS 審查用的完整 prompt，讓 Claude Code、Codex、Antigravity 用同一份 prompt 審查。

用法：
  python scripts/build_review_prompt.py consistency docs/SDS/03-5_庫存與時段_Resources.md
  python scripts/build_review_prompt.py design docs/SDS/03-5_庫存與時段_Resources.md --context docs/diagrams/sds-3-5-resources-class.puml
  python scripts/build_review_prompt.py consistency docs/SDS/03-5_庫存與時段_Resources.md --since 1a2b3c4 --round 2
  python scripts/build_review_prompt.py design docs/SDS/03-5_庫存與時段_Resources.md --stdout | claude -p

產出 review/runs/<日期>_<檔名>_<類型>/ 底下的 prompt.md 與 meta.json。
審查標準取自 REVIEW.md 中以 <!-- section: 名稱 --> 標記的段落。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REVIEW_MD = ROOT / "REVIEW.md"
SRS_MD = ROOT / "docs" / "SRS.md"
DECISIONS_MD = ROOT / "docs" / "SRS_決議紀錄.md"
GLOSSARY_MD = ROOT / "CONTEXT.md"
RUNS_DIR = ROOT / "review" / "runs"
TAIPEI = timezone(timedelta(hours=8))

REVIEW_TYPES = {"consistency": "一致性審查", "design": "設計原則審查"}
TOOL_OUTPUTS = ["claude.md", "codex.md", "antigravity.md"]
SIZE_WARNING_CHARS = 150_000

SECTION_RE = re.compile(r"<!--\s*section:\s*([\w-]+)\s*-->(.*?)<!--\s*/section\s*-->", re.S)
REQ_PREFIX = r"(?:FR|NFR|EI|MNT|CAP|DR)"
# 例：FR-009、FR-006、009、018、FR-001～003（同前綴的簡寫清單與範圍）
REQ_RE = re.compile(
    rf"(?<![A-Za-z0-9])({REQ_PREFIX})-(\d{{3}})(?!\d)"
    rf"((?:\s*[、，,～~]\s*(?:\1-)?\d{{3}}(?!\d))*)"
)
REQ_TAIL_RE = re.compile(rf"([、，,～~])\s*(?:{REQ_PREFIX}-)?(\d{{3}})")
REQ_HEADING_RE = re.compile(rf"^({REQ_PREFIX}-\d{{3}})(?!\d)")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*\S)\s*$")
MAX_RANGE = 50


def fail(message: str) -> None:
    print(f"錯誤：{message}", file=sys.stderr)
    sys.exit(1)


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except FileNotFoundError:
        fail(f"找不到檔案 {path}")
    except UnicodeDecodeError:
        fail(f"{path} 不是 UTF-8 文字檔")
    raise AssertionError("unreachable")


def rel(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        fail(f"{path} 不在專案資料夾內")
    raise AssertionError("unreachable")


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def git(*args: str) -> str | None:
    try:
        result = subprocess.run(
            ["git", "-c", "core.quotepath=off", "-C", str(ROOT), *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return None
    return result.stdout.rstrip("\n")


def review_sections() -> dict[str, str]:
    sections = {name: body.strip() for name, body in SECTION_RE.findall(read_text(REVIEW_MD))}
    for required in ["common", "incremental", *REVIEW_TYPES]:
        if required not in sections:
            fail(f"REVIEW.md 缺少 <!-- section: {required} --> 段落")
    return sections


def extract_req_ids(text: str) -> list[str]:
    found: set[tuple[str, int]] = set()
    for match in REQ_RE.finditer(text):
        prefix, previous = match.group(1), int(match.group(2))
        found.add((prefix, previous))
        for separator, digits in REQ_TAIL_RE.findall(match.group(3)):
            number = int(digits)
            if separator in "～~" and 0 < number - previous <= MAX_RANGE:
                found.update((prefix, n) for n in range(previous + 1, number + 1))
            else:
                found.add((prefix, number))
            previous = number
    return [f"{prefix}-{number:03d}" for prefix, number in sorted(found)]


def srs_requirement_blocks(srs_text: str) -> dict[str, str]:
    """以需求編號開頭的標題為單位，擷取到下一個同級或更高級標題為止。"""
    lines = srs_text.splitlines()
    headings: list[tuple[int, int, str]] = []
    in_fence = False
    for index, line in enumerate(lines):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            continue
        match = None if in_fence else HEADING_RE.match(line)
        if match:
            headings.append((index, len(match.group(1)), match.group(2)))

    blocks: dict[str, str] = {}
    for position, (start, level, title) in enumerate(headings):
        id_match = REQ_HEADING_RE.match(title)
        if not id_match:
            continue
        end = next(
            (line_no for line_no, next_level, _ in headings[position + 1 :] if next_level <= level),
            len(lines),
        )
        blocks[id_match.group(1)] = "\n".join(lines[start:end]).strip()
    return blocks


def tagged(tag: str, body: str, **attributes: str) -> str:
    attrs = "".join(f' {key}="{value}"' for key, value in attributes.items())
    return f"<{tag}{attrs}>\n{body.rstrip()}\n</{tag}>"


def run_dir_for(targets: list[Path], review_type: str, round_no: int) -> Path:
    stem = re.sub(r'[<>:"/\\|?*\s]+', "_", targets[0].stem)
    if len(targets) > 1:
        stem += f"等{len(targets)}份"
    name = f"{datetime.now(TAIPEI):%Y-%m-%d}_{stem}_{review_type}"
    if round_no > 1:
        name += f"_r{round_no}"
    candidate, suffix = RUNS_DIR / name, 2
    while candidate.exists():
        candidate, suffix = RUNS_DIR / f"{name}-{suffix}", suffix + 1
    return candidate


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="組出 SDS 審查 prompt（審查標準見 REVIEW.md）")
    parser.add_argument("type", choices=REVIEW_TYPES, help="consistency＝一致性審查；design＝設計原則審查（HW5 Part B）")
    parser.add_argument("targets", nargs="+", type=Path, help="待審文件")
    parser.add_argument("--context", nargs="*", type=Path, default=[], help="額外提供的依據，例如類別圖 .puml 或程式碼")
    parser.add_argument("--since", help="第 2 輪起使用：上一輪審查時的 commit，只審之後的修改")
    parser.add_argument("--round", type=int, default=None, help="審查輪次（預設：有 --since 時為 2，否則為 1）")
    parser.add_argument("--stdout", action="store_true", help="同時把 prompt 輸出到標準輸出，方便用管線交給 CLI 工具")
    return parser.parse_args()


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    args = parse_args()
    round_no = args.round or (2 if args.since else 1)
    if round_no < 1:
        fail("--round 必須是正整數")
    if round_no > 1 and not args.since:
        fail("第 2 輪以後請加上 --since <上一輪審查時的 commit>，才能只審本輪修改")

    sections = review_sections()
    targets = [(path, read_text(path)) for path in args.targets]
    contexts = [(path, read_text(path)) for path in args.context]
    srs_text, decisions_text, glossary_text = read_text(SRS_MD), read_text(DECISIONS_MD), read_text(GLOSSARY_MD)

    diff_text = None
    if args.since:
        if git("rev-parse", "--verify", "--quiet", f"{args.since}^{{commit}}") is None:
            fail(f"找不到 commit {args.since}")
        diff_text = git("diff", args.since, "--", *(rel(path) for path, _ in targets))
        if not diff_text:
            fail(f"待審文件在 {args.since} 之後沒有修改，不需要再審")

    req_ids = extract_req_ids("\n".join(text for _, text in targets))
    blocks = srs_requirement_blocks(srs_text)
    found_ids = [req for req in req_ids if req in blocks]
    missing_ids = [req for req in req_ids if req not in blocks]

    parts = [
        f"# 審查任務：{REVIEW_TYPES[args.type]}（第 {round_no} 輪）",
        "以下依序提供待審文件、審查依據，最後是審查標準與回報格式。請讀完全部內容後再開始審查。",
        "## 待審文件",
        *(tagged("target", text, path=rel(path)) for path, text in targets),
    ]
    if diff_text:
        parts += ["## 本輪修改", tagged("diff", diff_text, since=args.since)]
    parts.append("## 審查依據")
    if found_ids:
        parts.append("### SRS 相關需求（依待審文件引用的編號擷取）")
        parts += [tagged("requirement", blocks[req], id=req, source=rel(SRS_MD)) for req in found_ids]
    if missing_ids:
        parts.append(
            f"以下編號沒有獨立的 SRS 段落，未擷取：{'、'.join(missing_ids)}。"
            "若需要它們的內容卻無法取得 SRS 全文，請標示「待確認」。"
        )
    parts += [
        tagged("decisions", decisions_text, path=rel(DECISIONS_MD)),
        tagged("glossary", glossary_text, path=rel(GLOSSARY_MD)),
        *(tagged("context", text, path=rel(path)) for path, text in contexts),
        "## 審查標準與回報格式",
        sections["common"],
        sections[args.type],
    ]
    if round_no > 1:
        parts.append(sections["incremental"])
    prompt = "\n\n".join(parts) + "\n"

    target_paths = [rel(path) for path, _ in targets]
    dirty = git("status", "--porcelain", "--", *target_paths)
    run_dir = run_dir_for([path for path, _ in targets], args.type, round_no)
    run_dir.mkdir(parents=True)
    (run_dir / "prompt.md").write_text(prompt, encoding="utf-8", newline="\n")
    meta = {
        "generated_at": datetime.now(TAIPEI).isoformat(timespec="seconds"),
        "type": args.type,
        "round": round_no,
        "commit": git("rev-parse", "HEAD"),
        "since": args.since,
        "targets_uncommitted": bool(dirty),
        "review_md_sha256": sha256(read_text(REVIEW_MD)),
        "files": [
            {"role": role, "path": rel(path), "sha256": sha256(text)}
            for role, items in (
                ("target", targets),
                ("context", contexts),
                ("basis", [(SRS_MD, srs_text), (DECISIONS_MD, decisions_text), (GLOSSARY_MD, glossary_text)]),
            )
            for path, text in items
        ],
        "srs_requirements_included": found_ids,
        "srs_requirements_missing": missing_ids,
        "prompt_chars": len(prompt),
        "expected_outputs": TOOL_OUTPUTS + ["merged.md"],
    }
    (run_dir / "meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )

    info = sys.stderr if args.stdout else sys.stdout
    print(f"已產生 {rel(run_dir / 'prompt.md')}（{len(prompt):,} 字元）", file=info)
    print(f"擷取 SRS 需求：{'、'.join(found_ids) or '無'}", file=info)
    if missing_ids:
        print(f"沒有獨立段落、未擷取：{'、'.join(missing_ids)}", file=info)
    if dirty:
        print("注意：待審文件有尚未 commit 的修改，meta.json 的 commit 與實際內容不符。建議先 commit 再審查。", file=info)
    if len(prompt) > SIZE_WARNING_CHARS:
        print("注意：prompt 很長，部分工具可能截斷。可以把待審文件拆開分次審查。", file=info)
    print(
        f"下一步：把 prompt.md 原封不動交給各工具，完整輸出存成 {'、'.join(TOOL_OUTPUTS)}，"
        "檔案開頭註明工具與模型名稱。",
        file=info,
    )
    if args.stdout:
        sys.stdout.write(prompt)


if __name__ == "__main__":
    main()
