# SDS 撰寫流程（AI 輔助）

> 建立 2026-11-30｜[回 SDS 索引](./SDS.md) · [工作追蹤](./SDS_工作追蹤.md) · [審查標準](../REVIEW.md)

本流程以 **一個元件** 為單位（例如 3.5 Resources），從起草到合併約 9 個步驟。AI 負責起草與審查，人負責判斷與決定。第 1、2、4 章與附錄也照同樣步驟，只是沒有類別圖。

## 分工原則

| AI 可以做 | 只能由人做 |
| --- | --- |
| 依來源起草本文、類別圖、表格 | 決定設計：設計決策、取捨、介面怎麼切 |
| 標出來源沒寫、互相矛盾的地方 | 確認不變式與【待確認】項目的答案 |
| 審查一致性與設計原則 | 對每則審查意見決定修改或保留 |
| 產生測試骨架與程式骨架 | 決定風險等級、核准合併 |

**三條規則**：

1. **AI 只根據來源撰寫**：SRS、SRS 決議紀錄、CONTEXT.md、SAD、SDS 設計決策章節。來源沒寫的，一律寫 `【待確認】`，不讓 AI 補想像的內容。
2. **AI 不改業務規則與已採納的決策**：認為有問題時，列在回覆的「建議」裡，由人決定要不要處理。
3. **起草的工具不審查自己的草稿**：例如 Claude Code 起草，就由 Codex 或 Antigravity 做第 5 步的自我檢查。

## 流程

| 步驟 | 誰做 | 做什麼 | 產出 |
| --- | --- | --- | --- |
| 1. 開工 | 人 | 開分支 `sds/3-5-resources`；讀骨架每節的註解；確認 YAML 區塊的不變式 | 分支 |
| 2. 類別圖草稿 | AI | 用〈提示詞 A〉依 SAD 起草 `.mmd` | `docs/diagrams/sds-3-x-<元件>-class.mmd` |
| 3. 確認類別圖 | 人 | 在 GitHub 或 VS Code 預覽圖並檢查；決定圖中的【待確認】；必要時請 AI 修改 | 定稿的類別圖 |
| 4. 本文草稿 | AI | 用〈提示詞 B〉起草 3.x.1～3.x.6 | 元件檔草稿、【待確認】清單、AI 建議 |
| 5. 作者審閱 | 人 | 逐句對照來源；回答所有【待確認】；設計判斷用自己的話改寫；確認圖文一致 | 作者版本 |
| 6. 自我檢查 | 另一個 AI | 新對話，用〈提示詞 C〉從讀者角度找看不懂、對不上的地方；作者修正 | 修正後的元件檔 |
| 7. 機械檢查 | 腳本 | 執行 `python scripts/check_sds.py`：需求對應、章節、設計決策、術語、圖、連結、待填標記 | 沒有錯誤 |
| 8. 一致性審查 | 3 個 AI＋人 | 依 [REVIEW.md](../REVIEW.md) 產生 prompt，交給 Claude、Codex、Antigravity；合併成 `merged.md`；作者逐則回覆修改或保留（附理由） | `review/runs/…/merged.md` |
| 9. 核准與合併 | 人 | 依風險等級取得核准（高 2 人、中 1 人）；更新[工作追蹤](./SDS_工作追蹤.md)狀態；記錄 AI 使用 | 合併到 main |

- 第 8 步最多 3 輪；第 2 輪起加 `--since <上一輪 commit>`，只審修改。
- 一個 PR 只放一個元件，方便審查與分工。開 PR 時 GitHub 會自動帶入 [PR 範本](../.github/pull_request_template.md)，不適用的段落可以刪除。
- 元件順序依關鍵路徑：Resources、Orders 先做，因為設計原則審查需要它們的類別圖。

## AI 使用紀錄

本專案的研究目的之一是記錄 AI 參與了什麼，所以第 9 步在 [AI_usage_record](../AI_usage_record/README.md) 補一筆，至少寫：

- 元件、日期、使用的工具與模型
- 使用的提示詞（引用本文件的 A／B／C，有修改就附全文）
- AI 草稿被採用、改寫、刪除的大致比例，以及原因
- 【待確認】有幾項、由誰決定
- 人花在審閱與修改的時間

## 提示詞

撰寫規則都寫在 [AGENTS.md](../AGENTS.md)（只根據來源、標【待確認】、附出處、不改業務規則等），Claude Code、Codex、Antigravity 在 repo 中會自動讀取，所以提示詞只寫「做什麼」。

用法：選一個**任務模組**，需要時在後面接上**附加模組**，再把 `{…}` 換成下表的值。

### 替換值

| 元件 | `{元件檔}` | `{類別圖}` | `{小節}` |
| --- | --- | --- | --- |
| 3.1 Identity | `docs/SDS/03-1_身分與帳號_Identity.md` | `docs/diagrams/sds-3-1-identity-class.mmd` | 3.1.1～3.1.6 |
| 3.2 Merchant | `docs/SDS/03-2_商家與營業_Merchant.md` | `docs/diagrams/sds-3-2-merchant-class.mmd` | 3.2.1～3.2.6 |
| 3.3 Catalog | `docs/SDS/03-3_商品_Catalog.md` | `docs/diagrams/sds-3-3-catalog-class.mmd` | 3.3.1～3.3.6 |
| 3.4 CartQuote | `docs/SDS/03-4_購物車與報價_CartQuote.md` | `docs/diagrams/sds-3-4-cartquote-class.mmd` | 3.4.1～3.4.6 |
| 3.5 Resources | `docs/SDS/03-5_庫存與時段_Resources.md` | `docs/diagrams/sds-3-5-resources-class.mmd` | 3.5.1～3.5.6 |
| 3.6 Orders | `docs/SDS/03-6_訂單與交易_Orders.md` | `docs/diagrams/sds-3-6-orders-class.mmd` | 3.6.1～3.6.6 |
| 3.7 Notifications | `docs/SDS/03-7_通知與工作台_Notifications.md` | `docs/diagrams/sds-3-7-notifications-class.mmd` | 3.7.1～3.7.6 |
| 3.8 AdministrationQuery | `docs/SDS/03-8_查詢與統計_AdministrationQuery.md` | `docs/diagrams/sds-3-8-administrationquery-class.mmd` | 3.8.1～3.8.6 |
| 3.9 Audit | `docs/SDS/03-9_操作紀錄_Audit.md` | `docs/diagrams/sds-3-9-audit-class.mmd` | 3.9.1～3.9.6 |

其他變數：`{審查紀錄}` 為該輪的 `review/runs/<資料夾>/merged.md`。

### 任務模組

**A：類別圖草稿**

```text
依 docs/diagrams/README.md 起草 {類別圖}。來源見 {元件檔} 第一節的註解。
```

**B：本文草稿**

```text
起草 {元件檔} 的 {小節}，來源見各節註解，類別圖以 {類別圖} 為準。
```

**C：自我檢查**（用另一個工具、新對話）

```text
以第一次讀的組員身分閱讀 {元件檔}，不要修改檔案。
列出看不懂的地方、和 SRS／CONTEXT.md／類別圖對不上的地方，以及還不足以實作或寫測試的小節，每點附小節編號。
```

**D：依審查意見修改**

```text
依 {審查紀錄} 中決定「修改」的項目修改 {元件檔}，決定「保留」的不要動。完成後列出每一項改了哪裡。
```

### 附加模組

接在任務模組後面，可以多個一起用。

| 模組 | 內容 | 什麼時候用 |
| --- | --- | --- |
| 限定範圍 | `只處理 {小節} 中的 3.x.y，其他小節不要動。` | 只想重寫某一節 |
| 只列問題 | `先不要修改檔案，只列出你打算怎麼寫與【待確認】清單。` | 想先看方向再讓 AI 動手 |
| 參考範例 | `寫法參考已完成的 <檔案>。` | 已有寫好的元件可以對照 |
| 網頁版 | `以下是專案規則與相關檔案：` 後面貼上 AGENTS.md 與相關檔案全文 | 使用讀不到 repo 的工具 |

範例（只重寫 3.5.2，先看方向）：

```text
起草 docs/SDS/03-5_庫存與時段_Resources.md 的 3.5.1～3.5.6，來源見各節註解，類別圖以 docs/diagrams/sds-3-5-resources-class.mmd 為準。
只處理 3.5.1～3.5.6 中的 3.5.2，其他小節不要動。
先不要修改檔案，只列出你打算怎麼寫與【待確認】清單。
```
