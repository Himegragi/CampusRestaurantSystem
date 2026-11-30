# 圖的繪製規範

本資料夾存放 SDS 使用的所有圖。HW5 規定每張圖都以 `.mmd`（Mermaid）或 `.puml`（PlantUML）原始檔 commit 到 Git，SDS 本文放產生出來的圖片（課程第 4 章 p.71「diagrams as code」）。

範例：[sds-3-5-resources-class.puml](./sds-3-5-resources-class.puml)（3.5 Resources 類別圖）。

## 依據的標準

| 標準 | 用在哪裡 |
| --- | --- |
| UML 2.5（OMG） | 類別圖、循序圖、狀態圖、元件圖與套件圖的符號 |
| C4 model | 架構圖分層：每張圖只畫一個層級（Context、Container、Component、Code） |
| ISO/IEC/IEEE 42010 | 每張圖都要說明畫給誰看、回答什麼問題 |

## 每個章節用什麼圖

| SDS 章節 | 圖的種類 | 工具 | 檔名 |
| --- | --- | --- | --- |
| 2.1 架構 | UML 元件圖或套件圖 | PlantUML | `architecture-modules.puml` |
| 3.x.1 設計描述 | UML 類別圖 | PlantUML | `sds-3-<x>-<元件>-class.puml` |
| 3.x.2 流程 | UML 循序圖、狀態圖 | Mermaid（可沿用 SAD 的圖） | `<元件>-<流程>.mmd` |

- **類別圖、元件圖用 PlantUML**：可見性、stereotype、package、註解的語法比 Mermaid 完整。
- **不要用 Mermaid 的 `classDiagram` 畫模組**：SAD 圖 0 是這種畫法；在 UML 裡，模組之間的關係應該用元件圖或套件圖表達。
- 檔名一律小寫英文、用 `-` 連接，元件名稱用 SAD 的英文名稱。沿用 SAD 的圖時，對照表見 [SDS 索引〈圖檔規劃〉](../SDS.md#圖檔規劃)。

## 內容規則

1. **一張圖只回答一個問題**。`title` 寫圖號與這個問題，檔案開頭用註解寫來源文件。
2. **用語**：類別、方法、欄位用 SAD 的英文識別名稱（例如 `reserveOrderResources`）；標題、註解、關聯說明用 [領域詞彙](../../CONTEXT.md) 的中文術語。
3. **不用顏色表達意思**。Word 印成黑白時顏色會消失，請改用 stereotype 或註解。PlantUML 加上 `skinparam monochrome true`。
4. **連線只用水平與垂直線**：
   - PlantUML 類別圖、元件圖在 `@startuml` 下一行加上 `!pragma layout elk`。ELK 只畫水平與垂直線，不需要 Graphviz（見下方〈不使用 Graphviz〉）。
   - Mermaid 流程圖在檔案第一行加上 `%%{init: {"flowchart": {"curve": "step"}}}%%`。循序圖的訊息線本來就是水平線，不需要設定。
5. **圖與文字一致**：圖中出現的類別、方法、狀態，本文都要提到；修改圖時，同一個 commit 一起改本文。HW5 評分會檢查這一點。
6. **不確定的地方寫進註解並標「待確認」**，不要畫成已定案的樣子。

## 類別圖（3.x.1）

畫到 SDS 的層級，讓讀者看得出「誰可以呼叫什麼、內部怎麼分工、依賴哪些抽象」。這張圖也是 HW5 Part B 交給 AI 審查的材料。

| 要畫 | 寫法 |
| --- | --- |
| 對外介面 | `interface X <<interface>>`，方法用 `+` |
| 只在模組內使用的類別 | stereotype `<<internal>>`，方法用 `~`（package-private） |
| 資料實體 | `<<entity>>`，欄位用 `-`；只畫和本元件設計有關的欄位 |
| 外部依賴 | 畫成其他 package 裡的 `<<interface>>`（例如 `Clock`、`TransactionContext`），表示依賴的是抽象（DIP） |
| 呼叫者 | 其他模組畫成一個空類別（`<<module>>`、`<<HTTP>>`、`<<worker>>`），用虛線箭頭指向它使用的介面 |
| 不變式 | 用 `note` 標在負責保證它的類別旁，並附需求編號 |

關聯符號：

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

## 不使用 Graphviz

團隊不安裝 Graphviz。PlantUML 預設用 Graphviz 排版，所以類別圖、元件圖等以方框和連線為主的圖，一律改用 PlantUML 內建的版面引擎：

| 引擎 | 寫法 | 說明 |
| --- | --- | --- |
| **ELK（預設）** | `!pragma layout elk` | 自 PlantUML V1.2024.6 起內建於 `plantuml.jar`。只畫水平與垂直線。官方標示仍是 alpha 版，不支援全部功能 |
| smetana（備用） | `!pragma layout smetana` | 內建的 Graphviz Java 移植版。ELK 畫不出來或版面很亂時改用；線條可能不是直橫線 |

- 所有組員使用 **PlantUML V1.2024.6 以上**的同一個版本，產生的圖才會一致。
- 循序圖不需要設定，PlantUML 本來就不用 Graphviz 排版循序圖。
- ELK 對註解（`note`）、連線標籤、`-up->` 這類方向提示的處理，官方文件沒有說明。產生圖片後若位置不對，先刪掉方向提示或縮短標籤；仍然不行再改用 smetana。

## 在 SDS 中引用圖

本文直接引用原始檔，轉成 Word 時才換成 PNG：

```markdown
![圖 3.5-A Resources 類別圖](../diagrams/sds-3-5-resources-class.puml)
```

GitHub 上這行會顯示成無法載入的圖片，這是正常的；要看圖請開原始檔或產生圖片。`scripts/check_sds.py` 會檢查引用的檔案是否存在。

## 從 SAD 抽出 Mermaid 圖

```bash
python scripts/extract_sad_diagrams.py          # 依 SDS 索引〈圖檔規劃〉建立還不存在的 .mmd
python scripts/extract_sad_diagrams.py --force  # 覆寫已存在的檔案（會蓋掉手動修改）
```

抽出的流程圖會自動加上直橫線設定，檔案開頭註明來源。抽出後若修改了圖，SAD 原文要不要同步由負責人決定。

## 產生圖片

在本機產生 PNG（SVG 貼進 Word 時常會變形）。需要 Java、V1.2024.6 以上的 `plantuml.jar`（用環境變數 `PLANTUML_JAR` 或 `--plantuml-jar` 指定位置）與 Node.js。

```bash
python scripts/build_sds_docx.py --diagrams-only   # 產生 docs/diagrams/ 所有的圖到 build/diagrams/
python scripts/build_sds_docx.py                   # 產生本文引用的圖，並輸出 build/SDS.docx
```

產生的圖片與 Word 檔放在 `build/`，不 commit；Git 裡以原始檔為準。Mermaid 圖以 `neutral` 主題（灰階）產生，和 PlantUML 的 `monochrome` 一致，印成黑白也清楚。

## commit 前檢查

- [ ] 原始檔能產生圖片，沒有語法錯誤
- [ ] `title` 有圖號與要回答的問題
- [ ] 檔案開頭註明來源文件
- [ ] 圖中的名稱與本文、SAD、CONTEXT.md 一致
- [ ] 待確認的地方已用註解標出
- [ ] SDS〈附錄 C 圖的原始檔〉已登記這張圖
