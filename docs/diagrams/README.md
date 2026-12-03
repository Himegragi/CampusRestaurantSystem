# 圖的繪製規範

本資料夾存放 SDS 使用的所有圖。每張圖都是一個 Mermaid 原始檔（`.mmd`），commit 到 Git（課程第 4 章 p.71「diagrams as code」）。GitHub 會直接把 `.mmd` 顯示成圖，所以平常不需要產生圖片；只有繳交前轉成 Word 時才產生。

範例：[sds-3-5-resources-class.mmd](./sds-3-5-resources-class.mmd)（3.5 Resources 類別圖）。

## 依據的標準

| 標準 | 用在哪裡 |
| --- | --- |
| UML 2.5（OMG） | 類別圖、循序圖、狀態圖的符號 |
| C4 model | 架構圖分層：每張圖只畫一個層級（Context、Container、Component、Code） |
| ISO/IEC/IEEE 42010 | 每張圖都要說明畫給誰看、回答什麼問題 |

## 每個章節用什麼圖

| SDS 章節 | 圖的種類 | Mermaid 語法 | 檔名 |
| --- | --- | --- | --- |
| 2.1 架構 | 元件依賴圖（C4 Component 層級） | `flowchart`，每個元件一個節點，用 `subgraph` 分組 | `architecture-modules.mmd` |
| 3.x.1 設計描述 | UML 類別圖 | `classDiagram` | `sds-3-<x>-<元件>-class.mmd` |
| 3.x.2 流程 | UML 循序圖、狀態圖 | `sequenceDiagram`、`stateDiagram-v2`（可沿用 SAD 的圖） | `<元件>-<流程>.mmd` |

- **一律用 Mermaid**。Mermaid 沒有 UML 元件圖，架構圖用 `flowchart` 畫元件與依賴方向。
- **不要用 `classDiagram` 畫模組之間的關係**（SAD 圖 0 是這種畫法）：類別圖只畫一個元件內部的類別與它依賴的介面。
- 一個元件的類別圖要回答兩個以上的問題時，拆成多張，圖號依序編 A、B…；第二張起檔名用 `sds-3-<x>-<主要類別>-class.mmd`（例如 3.2 的 [MerchantLifecycle](./sds-3-2-merchantlifecycle-class.mmd)）。
- 檔名一律小寫英文、用 `-` 連接，元件名稱用 SAD 的英文名稱。沿用 SAD 的圖時，對照表見 [SDS 索引〈圖檔規劃〉](../SDS.md#圖檔規劃)。
- Mermaid 真的畫不出來時才用 PlantUML（`.puml`），轉 Word 時需要 Java 與 V1.2024.6 以上的 `plantuml.jar`，且要加 `!pragma layout elk`（團隊不安裝 Graphviz）。

## 標準檔頭

每個 `.mmd` 都以這段檔頭開始，第一個 `%%` 註解寫來源：

```text
---
title: 圖 3.5-A Resources 類別圖：三種呼叫者、各自的介面
config:
  flowchart:
    curve: step
  markdownAutoWrap: false
---
classDiagram
%% 來源：docs/SAD/05_庫存與時段_Resources.md
```

| 設定 | 作用 |
| --- | --- |
| `title` | 圖號與這張圖要回答的問題 |
| `curve: step` | 連線只用水平與垂直線（流程圖與類別圖都適用；循序圖本來就是水平線） |
| `markdownAutoWrap: false` | 不自動換行，避免長的方法名稱換行後與下一行重疊 |

不要使用 `layout: elk`：部分 Mermaid 版本沒有內建 ELK，遇到時會直接無法顯示。

## 內容規則

1. **一張圖只回答一個問題**，寫在 `title`。
2. **用語**：類別、方法、欄位用 SAD 的英文識別名稱（例如 `reserveOrderResources`）；標題與連線說明用 [領域詞彙](../../CONTEXT.md) 的中文術語。
3. **不用顏色表達意思**。Word 印成黑白時顏色會消失，請改用 stereotype（`<<internal>>`）表達。
4. **圖與文字一致**：圖中出現的類別、方法、狀態，本文都要提到；修改圖時，同一個 commit 一起改本文。HW5 評分會檢查這一點。
5. **不確定的地方用 `%%` 註解標「待確認」**，不要畫成已定案的樣子。

## 類別圖（3.x.1）

畫到 SDS 的層級，讓讀者看得出「誰可以呼叫什麼、內部怎麼分工、依賴哪些抽象」。這張圖也是 HW5 Part B 交給 AI 審查的材料。

| 要畫 | 寫法 |
| --- | --- |
| 分組 | `namespace Resources { ... }`（名稱只能用英文） |
| 對外介面 | 類別內寫 `<<interface>>`，方法用 `+` |
| 只在元件內使用的類別 | `<<internal>>`，方法用 `~`（package-private） |
| 資料實體 | `<<entity>>`，欄位用 `-`；只畫和本元件設計有關的欄位 |
| 列舉 | `<<enumeration>>`，每行一個值 |
| 外部依賴 | 畫成其他 `namespace` 裡的 `<<interface>>`（例如 `Clock`、`TransactionContext`），表示依賴的是抽象（DIP） |
| 呼叫者 | 其他元件畫成只有 stereotype 的類別（`<<module>>`、`<<HTTP>>`、`<<worker>>`），用虛線箭頭指向它使用的介面 |
| 不變式 | 不畫進圖裡（Mermaid 的 note 位置無法控制），用 `%%` 註解列出並寫進本文 3.x.1 |

方法寫成 `+name(params) ReturnType`。關聯符號：

| 符號 | 意思 | 什麼時候用 |
| --- | --- | --- |
| `A ..> B` | 依賴 | A 只是呼叫或使用 B |
| `A --> B` | 關聯 | A 長期持有 B（例如以欄位注入） |
| `A ..\|> B` | 實作 | A 實作介面 B |
| `A --\|> B` | 繼承 | A 是 B 的子類別 |
| `A *-- B` | 組合 | B 屬於 A，A 消失 B 也跟著消失 |

省略 getter、setter、建構子，以及和設計判斷無關的欄位。

## 循序圖與狀態圖（3.x.2）

- 至少畫一條失敗路徑，用 `alt`；並行競爭用 `par`；可選步驟用 `opt`。這對應 [REVIEW.md](../../REVIEW.md) 一致性審查第 4 條。
- 交易的開始與提交要畫出來，並標出由誰持有交易。
- 狀態圖的轉移寫成 `事件 [條件] / 動作`，並畫出初始與終止狀態。

## 在 SDS 中引用圖

本文用**獨立一行的連結**指向原始檔。在 GitHub 上點連結就會看到圖；轉成 Word 時，這一行會換成產生的圖片：

```markdown
[圖 3.5-A Resources 類別圖](../diagrams/sds-3-5-resources-class.mmd)
```

不要用圖片語法 `![...](x.mmd)`：GitHub 會顯示成破圖。`scripts/check_sds.py` 會檢查這點，以及連結的檔案是否存在。

## 預覽

- **GitHub**：直接開 `.mmd` 檔。
- **VS Code**：安裝支援 Mermaid 的預覽外掛，開啟 `.mmd` 檔預覽。

## 從 SAD 抽出 Mermaid 圖

```bash
python scripts/extract_sad_diagrams.py          # 依 SDS 索引〈圖檔規劃〉建立還不存在的 .mmd
python scripts/extract_sad_diagrams.py --force  # 覆寫已存在的檔案（會蓋掉手動修改）
```

抽出的檔案會自動加上標準檔頭，並註明來源。抽出後若修改了圖，SAD 原文要不要同步由負責人決定。

## 繳交前產生圖片與 Word

需要 Node.js（Mermaid 以 npx 執行 mermaid-cli，第一次會下載）與 pandoc。

```bash
python scripts/build_sds_docx.py --diagrams-only   # 確認每張圖都能產生，輸出到 build/diagrams/
python scripts/build_sds_docx.py                   # 產生本文連結的圖，並輸出 build/SDS.docx
```

圖以 `neutral` 主題（灰階）產生，印成黑白也清楚。`build/` 不 commit；Git 裡以原始檔為準。

## commit 前檢查

- [ ] 使用標準檔頭，`title` 有圖號與要回答的問題
- [ ] 第一個 `%%` 註解寫來源文件
- [ ] 在 GitHub 或 VS Code 預覽能正確顯示
- [ ] 圖中的名稱與本文、SAD、CONTEXT.md 一致
- [ ] 待確認的地方已用 `%%` 註解標出
- [ ] SDS〈附錄 C 圖的原始檔〉已登記這張圖
