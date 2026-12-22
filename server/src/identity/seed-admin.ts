import { Client } from 'pg'
import { isValidEmail, normalizeEmail } from './email'

export type SeedAdminResult = 'CREATED' | 'EXISTS'

// 建立第一位管理員；同一信箱已是管理員則不動作，已是其他角色則拋錯
export async function seedAdmin(databaseUrl: string, rawEmail: string): Promise<SeedAdminResult> {
  const email = normalizeEmail(rawEmail)
  if (!isValidEmail(email)) throw new Error(`FIRST_ADMIN_EMAIL 格式不正確：${rawEmail}`)
  const client = new Client({ connectionString: databaseUrl, options: '-c TimeZone=Asia/Taipei' })
  await client.connect()
  try {
    const inserted = await client.query(
      `INSERT INTO accounts (email, role) VALUES ($1, 'ADMIN') ON CONFLICT (email) DO NOTHING RETURNING id`,
      [email],
    )
    if (inserted.rowCount) return 'CREATED'
    const { rows } = await client.query('SELECT role FROM accounts WHERE email = $1', [email])
    if (rows[0]?.role === 'ADMIN') return 'EXISTS'
    throw new Error(`信箱 ${email} 已是${rows[0]?.role === 'MERCHANT' ? '商家' : '學生'}帳號，不能設為管理員`)
  } finally {
    await client.end()
  }
}

if (require.main === module) {
  const url = process.env.DATABASE_URL
  const email = process.env.FIRST_ADMIN_EMAIL
  if (!url || !email) {
    console.error('缺少環境變數 DATABASE_URL 或 FIRST_ADMIN_EMAIL')
    process.exit(1)
  }
  seedAdmin(url, email).then(
    (r) => console.log(r === 'CREATED' ? '已建立管理員帳號' : '管理員帳號已存在，沒有變更'),
    (err) => {
      console.error(err instanceof Error ? err.message : err)
      process.exit(1)
    },
  )
}
