工具與模型：Claude Code（Claude Opus 5.5）
審查時的 commit：099dc40（分支 docs/mvp-baseline；`mvp/SDS.md`、`mvp/需求.md` 最後修改於 6733b5a）

# MVP SDS v1.1 一致性審查

## C1 `ORDER_STATE_CHANGED` 沒有規定顯示文字

- **位置**：SDS 3.3.2「狀態操作」步驟 2、3.3.3 `POST /orders/:id/cancel` 與 `POST /merchant/orders/:id/:action` 的錯誤欄、3.3.6 FR-016；2.2「錯誤格式」。
- **依據**：需求 FR-016「兩個操作同時發生時，只有先成功的一方生效，另一方收到「訂單狀態已改變」」。
- **問題**：SDS 只定義錯誤碼 `ORDER_STATE_CHANGED` 與「目前狀態」，沒有寫 `message`。2.2 規定前端直接顯示 `message`，所以畫面文字完全取決於實作者自訂的字串，可能和需求指定的「訂單狀態已改變」不同。同樣有指定文字的 FR-005，SDS 已在 3.3.3 寫明 `MERCHANT_NOT_ACCEPTING` 的 `message` 為「商家目前不接單」，FR-016 沒有比照。3.3.6 FR-016 的驗證只檢查「另一方收到 409」，也不會抓到文字不符。
- **建議**：在 3.3.3 的錯誤欄寫明 `409 ORDER_STATE_CHANGED`（`message` 為「訂單狀態已改變」），並在 3.3.6 FR-016 的驗證加上「失敗的一方收到的 `message` 為「訂單狀態已改變」」。
