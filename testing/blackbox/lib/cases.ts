import { STS_CASES, type StsCase } from '../../shared/sts-cases'

// 案例清單在 testing/shared/sts-cases.ts。這裡只寫黑箱（只看 HTTPS、Mailpit、瀏覽器、docker compose 輸出）
// 原理上無法驗證的條件：有 limits 的案例，測試全部通過時報告為「通過（部分條件未驗證）」。

export interface CaseDef extends StsCase {
  limits?: string[]
}

const LIMITS: Record<string, string[]> = {
  'TC-001-02': ['已使用的驗證碼再兌換後，錯誤次數與 Session 筆數不變：兩者都不出現在 API 回應；改以沒有新的 Session cookie、原 Session 仍有效判斷'],
  'TC-001-04': ['錯誤次數超過 5 次後是否繼續加計，對外沒有可觀察的差異'],
  'TC-002-01': ['Session 24 小時後到期：黑箱無法快轉伺服器時鐘'],
  'TC-005-02': ['無法指定兩個交易取得鎖的先後順序；改以同時送出後「暫停回應之後的送單全被拒、訂單數與扣減量一致」判斷'],
  'TC-009-01': ['資料庫 CHECK（擋負數、允許超過 9,999）：黑箱不直接寫入資料庫'],
  'TC-015-02': ['無法保證兩個請求都在對方提交前查無原單（剩 1 份走檢查失敗、剩 2 份走唯一限制的兩條路徑）；以多個請求同時送出的結果判斷'],
  'TC-017-02': ['取消者（cancelled_by）沒有出現在任何 API 回應或畫面，黑箱無法讀取'],
  'TC-N01-01': ['「前端程式不使用 dangerouslySetInnerHTML」是原始碼檢查；黑箱改以畫面照原字顯示、沒有產生 script 元素、沒有跳出對話框判斷'],
  'TC-N01-02': ['未知例外回 500 且不洩漏內部訊息：黑箱找不到能讓伺服器拋出未預期例外的輸入'],
  'TC-DR-01': ['資料庫連線時區：黑箱無法查詢資料庫設定'],
}

export const CASES: CaseDef[] = STS_CASES.map((c) => ({ ...c, limits: LIMITS[c.id] }))
