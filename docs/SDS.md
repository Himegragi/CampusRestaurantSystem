# 校園點餐系統｜軟體設計規格書（SDS）

> SDS 草稿｜章節骨架 2026-11-27｜需求基線 [SRS v0.6](./SRS.md)｜架構基線 [SAD v0.6](./SAD.md)

本文件依課程提供的 SDS 範本撰寫（HW5），拆成多個 Markdown 檔方便分工。平常直接閱讀與撰寫 Markdown，繳交前才轉成 Word。每個檔案對應範本的一章或一個元件。撰寫步驟見 [SDS 撰寫流程](./SDS_撰寫流程.md)，後續工作與進度見 [SDS 工作追蹤](./SDS_工作追蹤.md)。

## 章節與分工

| 檔案 | 範本章節 | 風險等級 | 負責人 | 狀態 |
| --- | --- | --- | --- | --- |
| [封面與簡介](./SDS/00_封面與簡介.md) | 封面、1 | 中 | effwe | 骨架 |
| [架構概觀](./SDS/01_架構概觀.md) | 2 | 中 | effwe | 骨架 |
| [設計決策與理由](./SDS/02_設計決策與理由.md) | 2.4（HW5 新增） | 高 | 【待填】 | 骨架 |
| [3.1 身分與帳號](./SDS/03-1_身分與帳號_Identity.md) | 3.1 | 高 | 【待填】 | 骨架 |
| [3.2 商家與營業](./SDS/03-2_商家與營業_Merchant.md) | 3.2 | 中 | effwe | 審查中 |
| [3.3 商品](./SDS/03-3_商品_Catalog.md) | 3.3 | 中 | 【待填】 | 骨架 |
| [3.4 購物車與報價](./SDS/03-4_購物車與報價_CartQuote.md) | 3.4 | 中 | 【待填】 | 骨架 |
| [3.5 庫存與時段](./SDS/03-5_庫存與時段_Resources.md) | 3.5 | 高 | 【待填】 | 骨架 |
| [3.6 訂單與交易](./SDS/03-6_訂單與交易_Orders.md) | 3.6 | 高 | 【待填】 | 骨架 |
| [3.7 通知與工作台](./SDS/03-7_通知與工作台_Notifications.md) | 3.7 | 中 | 【待填】 | 骨架 |
| [3.8 查詢與統計](./SDS/03-8_查詢與統計_AdministrationQuery.md) | 3.8 | 中 | 【待填】 | 骨架 |
| [3.9 操作紀錄](./SDS/03-9_操作紀錄_Audit.md) | 3.9 | 中 | 【待填】 | 骨架 |
| [SOUP 識別](./SDS/04_SOUP識別.md) | 4 | 中 | 【待填】 | 骨架 |
| [關鍵需求](./SDS/05_關鍵需求.md) | 5 | 高 | 【待填】 | 骨架 |
| [附錄](./SDS/06_附錄.md) | 附錄 A～C（HW5） | 中 | 【待填】 | 骨架 |

風險等級決定修改時需要的人工審查：**高**＝2 位組員核准；**中**＝1 位；只改錯字、排版、連結＝作者自行合併。審查流程與標準見 [REVIEW.md](../REVIEW.md)。

## 撰寫規則

- **待填標記**：尚未完成的內容一律寫 `【待填】`，方便搜尋剩餘工作。版本號尚未鎖定的寫 `【待鎖定】`。
- **撰寫提示**：每節開頭的 `<!-- -->` 註解列出「要寫什麼」和「來源」。轉成 Word 時註解不會出現，寫完可以保留。
- **N/A**：範本章節不適用時寫「N/A：理由」，不能留空。
- **用語**：依 [領域詞彙](../CONTEXT.md)；設計決策引用 SAD 時寫「SAD D-07」，SDS 自己的決策用 DD-、HO- 編號。
- **圖**：每張圖都是 `docs/diagrams/` 底下的獨立 `.mmd` 檔（Mermaid，GitHub 可直接顯示）。本文用**獨立一行的連結**引用，例如 `[圖 3.5-A Resources 類別圖](../diagrams/sds-3-5-resources-class.mmd)`，轉成 Word 時才換成圖片（見[繪圖規範](./diagrams/README.md#在-sds-中引用圖)）。
- **檢查與轉檔**：`python scripts/check_sds.py` 做機械檢查；繳交前用 `python scripts/build_sds_docx.py` 輸出 `build/SDS.docx`。

## 圖檔規劃

| 圖 | 來源 | 原始檔 | 使用章節 |
| --- | --- | --- | --- |
| 模組依賴圖 | SAD 00 圖 3 | `docs/diagrams/architecture-modules.mmd` | 2.1 |
| 各元件類別圖 | 新畫（SAD 10 圖 4、5 是資料實體） | `docs/diagrams/sds-3-x-<元件>-class.mmd` | 3.x.1 |
| MerchantLifecycle 類別圖 | 新畫 | `docs/diagrams/sds-3-2-merchantlifecycle-class.mmd` | 3.2.1 |
| 商家停用的預覽與確認 | 新畫（依 SAD 02、06） | `docs/diagrams/merchant-disable.mmd` | 3.2.2 |
| 登入與一次性驗證 | SAD 01 圖 10 | `docs/diagrams/identity-login.mmd` | 3.1.2 |
| 管理設定的共通更新 | SAD 02 圖 11 | `docs/diagrams/merchant-settings-update.mmd` | 3.2.2 |
| 購物車至價格確認 | SAD 04 圖 12 | `docs/diagrams/cartquote-quote.mmd` | 3.4.2 |
| 庫存與容量的一次保留 | SAD 05 圖 13 | `docs/diagrams/resources-reserve.mmd` | 3.5.2 |
| 依原狀態處理資源 | SAD 05 圖 15 | `docs/diagrams/resources-release.mmd` | 3.5.2 |
| 訂單狀態圖 | SAD 06 圖 6 | `docs/diagrams/orders-state.mmd` | 3.6.2 |
| 送單識別與重播 | SAD 06 圖 7 | `docs/diagrams/orders-idempotency.mmd` | 3.6.2 |
| 建立訂單交易 | SAD 06 圖 8 | `docs/diagrams/orders-create.mmd` | 3.6.2 |
| 狀態操作檢查與提交 | SAD 06 圖 14 | `docs/diagrams/orders-command.mmd` | 3.6.2 |
| 接單與學生取消的競爭 | SAD 06 圖 16 | `docs/diagrams/orders-accept-cancel-race.mmd` | 3.6.2 |
| 交付核碼與未取 | SAD 06 圖 17 | `docs/diagrams/orders-pickup.mmd` | 3.6.2 |
| 通知投遞 | SAD 07 圖 9 | `docs/diagrams/notifications-delivery.mmd` | 3.7.2 |
| 管理查詢與統計 | SAD 08 圖 18 | `docs/diagrams/adminquery-flow.mmd` | 3.8.2 |
