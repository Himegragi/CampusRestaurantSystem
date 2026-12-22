// STS v0.3 §2 的 56 個測試案例（三套測試共用）。STS 新增、刪除或改名案例、改層級時，同步修改這裡。
// layers 與 priority 抄自 STS §2；各套件無法驗證的條件寫在各自的 cases.ts。

export interface StsCase {
  id: string
  req: string
  title: string
  /** STS §1.2 的層級：U 單元、I 整合、C 元件、E 端對端 */
  layers: string
  priority: '高' | '中'
}

export const STS_CASES: StsCase[] = [
  { id: 'TC-001-01', req: 'FR-001', title: '正確驗證碼登入；學生第一次登入建立帳號，商家與管理員用登記信箱登入', layers: 'I、E', priority: '高' },
  { id: 'TC-001-02', req: 'FR-001', title: '不存在、逾期、已使用、已作廢的驗證碼不能登入（輸錯見 TC-001-04）', layers: 'U、I', priority: '高' },
  { id: 'TC-001-03', req: 'FR-001', title: '60 秒內重寄被拒，滿 60 秒可重寄', layers: 'I、C', priority: '中' },
  { id: 'TC-001-04', req: 'FR-001', title: '同一組碼輸錯 5 次後作廢', layers: 'U、I', priority: '高' },
  { id: 'TC-002-01', req: 'FR-002', title: '未登入不能使用受保護功能', layers: 'I、C', priority: '高' },
  { id: 'TC-002-02', req: 'FR-002', title: '各角色只能做 §3 允許的事', layers: 'I', priority: '高' },
  { id: 'TC-002-03', req: 'FR-002', title: '不採信請求自己帶來的身分與商家編號', layers: 'I', priority: '高' },
  { id: 'TC-002-04', req: 'FR-002', title: '商家只讀得到、改得到自己的資料與商品', layers: 'I', priority: '高' },
  { id: 'TC-002-05', req: 'FR-002', title: '建立商家與管理員帳號；一個商家一個帳號', layers: 'I、C', priority: '中' },
  { id: 'TC-004-01', req: 'FR-004', title: '建立商家後資料正確，預設暫停接單', layers: 'I、C、E', priority: '中' },
  { id: 'TC-004-02', req: 'FR-004', title: '商家名稱、位置、取餐說明的長度限制', layers: 'I、C', priority: '中' },
  { id: 'TC-004-03', req: 'FR-004', title: '編輯商家資料', layers: 'I、C', priority: '中' },
  { id: 'TC-005-01', req: 'FR-005', title: '暫停接單時送單被拒並顯示「商家目前不接單」', layers: 'I、C', priority: '高' },
  { id: 'TC-005-02', req: 'FR-005', title: '送單與暫停同時發生，以當下設定判斷', layers: 'I', priority: '高' },
  { id: 'TC-007-01', req: 'FR-007', title: '商品單價邊界值', layers: 'I、C', priority: '中' },
  { id: 'TC-007-02', req: 'FR-007', title: '商品名稱長度邊界值', layers: 'I、C', priority: '中' },
  { id: 'TC-007-03', req: 'FR-007', title: '下架商品不在學生菜單，舊購物車送單被拒', layers: 'I', priority: '高' },
  { id: 'TC-007-05', req: 'FR-007', title: '編輯商品', layers: 'I、C', priority: '中' },
  { id: 'TC-009-01', req: 'FR-009', title: '可用量輸入範圍 0～9,999', layers: 'I', priority: '中' },
  { id: 'TC-009-02', req: 'FR-009', title: '同一商品多筆明細合併計算', layers: 'U、I', priority: '高' },
  { id: 'TC-009-03', req: 'FR-009', title: '同時搶最後 1 份，只有 1 人成功', layers: 'I、E', priority: '高' },
  { id: 'TC-009-04', req: 'FR-009', title: '可用量 0 仍維持上架，但不能加入購物車', layers: 'I、C、E', priority: '中' },
  { id: 'TC-009-05', req: 'FR-009', title: '加回不受 9,999 上限限制', layers: 'I', priority: '中' },
  { id: 'TC-010-01', req: 'FR-010', title: '修改菜單不影響已成立訂單', layers: 'I', priority: '高' },
  { id: 'TC-011-01', req: 'FR-011', title: '購物車只存在本機；加入其他商家商品前要確認並清空', layers: 'C', priority: '中' },
  { id: 'TC-011-02', req: 'FR-011', title: '數量與備註的邊界值', layers: 'C、I', priority: '中' },
  { id: 'TC-012-01', req: 'FR-012', title: '合計等於各筆小計之和，由伺服器計算', layers: 'I、C', priority: '高' },
  { id: 'TC-013-01', req: 'FR-013', title: '價格或名稱改變時拒絕送單並回傳最新資料', layers: 'I', priority: '高' },
  { id: 'TC-013-02', req: 'FR-013', title: '學生確認新價格後可以送出', layers: 'C', priority: '高' },
  { id: 'TC-014-01', req: 'FR-014', title: '任一項檢查不符，整單不成立且可用量不變', layers: 'I、C', priority: '高' },
  { id: 'TC-015-01', req: 'FR-015', title: '同一送單識別重送只成立一張訂單', layers: 'I', priority: '高' },
  { id: 'TC-015-02', req: 'FR-015', title: '同一送單識別同時送出只成立一張訂單', layers: 'I、E', priority: '高' },
  { id: 'TC-015-03', req: 'FR-015', title: '結果不明時先查證、保留原識別，不重複送單', layers: 'C、I、E', priority: '高' },
  { id: 'TC-015-04', req: 'FR-015', title: '連點送出只成立一張訂單（驗收展示 4）', layers: 'E', priority: '高' },
  { id: 'TC-016-01', req: 'FR-016', title: '依狀態表轉換，保存每次轉換時間', layers: 'U、I', priority: '高' },
  { id: 'TC-016-02', req: 'FR-016', title: '不在狀態表上的轉換一律拒絕', layers: 'U', priority: '高' },
  { id: 'TC-016-03', req: 'FR-016', title: '兩個操作同時發生，只有一方成功', layers: 'U、I、C', priority: '高' },
  { id: 'TC-017-01', req: 'FR-017', title: '學生只能取消待商家確認的訂單', layers: 'U、I', priority: '高' },
  { id: 'TC-017-02', req: 'FR-017', title: '拒單與商家取消必須填原因（1～100 字）', layers: 'I、C', priority: '中' },
  { id: 'TC-018-01', req: 'FR-018', title: '待商家確認的訂單被取消或拒單時加回可用量', layers: 'I、E', priority: '高' },
  { id: 'TC-018-02', req: 'FR-018', title: '重複或同時取消只加回一次', layers: 'I', priority: '高' },
  { id: 'TC-018-03', req: 'FR-018', title: '接單後取消、完成、未取都不加回', layers: 'U、I', priority: '高' },
  { id: 'TC-019-01', req: 'FR-019', title: '取餐碼錯誤不能完成', layers: 'I、C、E', priority: '高' },
  { id: 'TC-019-02', req: 'FR-019', title: '取餐碼為 4 位數字，只有下單學生看得到', layers: 'I、C、E', priority: '高' },
  { id: 'TC-020-01', req: 'FR-020', title: '只有可取餐的訂單能標記未取', layers: 'U、I', priority: '中' },
  { id: 'TC-021-01', req: 'FR-021', title: '學生只查得到自己的訂單', layers: 'I、C', priority: '高' },
  { id: 'TC-021-02', req: 'FR-021', title: '商家只查得到所屬訂單，可依狀態篩選', layers: 'I、C', priority: '高' },
  { id: 'TC-023-01', req: 'FR-023', title: '頁面在前景時定時更新', layers: 'C', priority: '中' },
  { id: 'TC-023-02', req: 'FR-023', title: '商家接單與學生送單 10 秒內出現在對方頁面', layers: 'E', priority: '高' },
  { id: 'TC-N01-01', req: 'NFR-001', title: '備註與原因以純文字顯示', layers: 'U、C、E', priority: '高' },
  { id: 'TC-N01-02', req: 'NFR-001', title: '錯誤訊息與日誌不含驗證碼、取餐碼、Session 編號', layers: 'I', priority: '高' },
  { id: 'TC-N01-03', req: 'NFR-001', title: 'Session cookie 屬性', layers: 'I', priority: '中' },
  { id: 'TC-N01-04', req: 'NFR-001', title: '透過 HTTPS 提供服務', layers: 'E', priority: '中' },
  { id: 'TC-N04-01', req: 'NFR-004', title: '手機 360 px 與桌面瀏覽器可完成驗收展示', layers: 'E', priority: '中' },
  { id: 'TC-N06-01', req: 'NFR-006', title: '操作顯示載入中、成功或失敗，伺服器確認前不顯示成功', layers: 'U、C、E', priority: '中' },
  { id: 'TC-DR-01', req: 'DR-001、DR-002', title: '金額為整數元，時間為 Asia/Taipei', layers: 'U、I', priority: '中' },
]
