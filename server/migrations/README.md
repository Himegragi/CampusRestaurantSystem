# Migrations

- 檔名格式 `NNNN_description.sql`（4 位數字開頭），依檔名排序套用，已套用的紀錄在 `schema_migrations`。
- 每個檔案在自己的交易中執行，失敗時只回滾該檔案。
- 已合併的檔案不要修改，要改請新增下一號檔案。
- 順序規則（SDS §2.1）：`merchants` 必須先於 `accounts` 建立，因為 `accounts.merchant_id` 參照 `merchants`。
- 執行：`npm run build && npm run migrate`（需要 `DATABASE_URL`）。
