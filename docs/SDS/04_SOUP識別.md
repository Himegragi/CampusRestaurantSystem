# 4 SOUP 識別

> SDS 草稿｜章節骨架 2026-11-27｜[回 SDS 索引](../SDS.md)

<!--
SOUP（Software of Unknown Provenance）指不是團隊自己開發的第三方軟體。
以下候選取自 SAD 00〈建議技術組合〉。SAD 寫明「實際版本於開發啟動時鎖定」，
請在 HW5 Part B 實作骨架時，依 package.json 填入實際版本，並再次確認授權。
SRS 需求如果是靠第三方軟體實現的，要在「對應需求」欄寫出來。
-->

| 名稱 | 用途 | 版本 | 授權 | 對應需求 |
| --- | --- | --- | --- | --- |
| Node.js | 後端執行環境 | 【待鎖定】 | MIT | — |
| TypeScript | 前後端程式語言 | 【待鎖定】 | Apache-2.0 | — |
| NestJS | 後端框架，管理元件的公開介面與依賴注入 | 【待鎖定】 | MIT | 【待填】 |
| React | 前端介面 | 【待鎖定】 | MIT | EI-001 |
| PostgreSQL | 資料庫；交易、列鎖、唯一限制 | 【待鎖定】 | PostgreSQL License | FR-009、FR-015 等並行一致性需求 |
| Mailpit | 模擬交付的電子郵件收件服務 | 【待鎖定】 | MIT | FR-001 |
| Docker Compose | 單機部署 | 【待鎖定】 | Apache-2.0 | — |
| 【待填】 | 單元測試框架（Jest 或 Vitest） | 【待鎖定】 | MIT | — |
