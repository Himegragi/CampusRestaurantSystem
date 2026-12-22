import { STS_CASES, type StsCase } from '../../shared/sts-cases'

// 案例清單在 testing/shared/sts-cases.ts。這裡只寫白箱（Vitest 直接呼叫程式、連測試用資料庫、jsdom 畫面）
// 原理上無法驗證、必須在執行中的系統與真實瀏覽器上判定的條件；這些由黑箱測試（testing/blackbox）補上。

export interface CaseDef extends StsCase {
  limits?: string[]
}

const LIMITS: Record<string, string[]> = {
  'TC-015-04': [
    '驗收展示 4 要在執行中的系統以真實瀏覽器連點；白箱分別證明「畫面連點只送出一次」（C）與「同一識別重送只成立一張訂單」（I），兩者串在一起的結果由黑箱判定',
  ],
  'TC-023-02': [
    '「10 秒內出現在對方頁面」是兩個瀏覽器之間的實際量測；白箱只證明伺服器提交後立即查得到（I）、頁面每 5 秒查詢並立即顯示（C）',
  ],
  'TC-N01-04': [
    '實際的 TLS 連線與 HTTP 轉 HTTPS 由黑箱驗證；白箱只檢查 Caddy 與 Compose 設定（只有 proxy 對外開 80/443、tls internal、app 與資料庫不對外）',
  ],
  'TC-N04-01': [
    '版面寬度要真實瀏覽器排版（jsdom 不計算版面），由黑箱在 360 px 與 1024 px 驗證；白箱只檢查 viewport 設定與樣式表沒有超過 360 px 的固定寬度',
  ],
}

export const CASES: CaseDef[] = STS_CASES.map((c) => ({ ...c, limits: LIMITS[c.id] }))
