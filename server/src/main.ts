import 'reflect-metadata'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AppModule } from './app.module'

// 前端靜態檔（SDS 2.3）：目錄不存在時（開發或測試未建置前端）略過，後端照常啟動
export function webRoot(): string {
  return process.env.WEB_ROOT ?? path.resolve(__dirname, '../public')
}

export function serveWeb(app: NestExpressApplication, root: string): boolean {
  if (!existsSync(root)) return false
  app.useStaticAssets(root, {
    index: 'index.html',
    setHeaders: (res: { setHeader(name: string, value: string): void }, filePath: string) => {
      // 檔名帶雜湊的資源可長期快取；index.html 每次都要重新驗證，才能拿到新版資源名稱
      if (path.basename(filePath) === 'index.html') {
        res.setHeader('Cache-Control', 'no-cache')
      } else if (filePath.split(path.sep).includes('assets')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      }
    },
  })
  return true
}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule)
  serveWeb(app, webRoot())
  app.enableShutdownHooks()
  await app.listen(process.env.PORT ?? 3000)
}

// 測試匯入本檔時不啟動伺服器
if (require.main === module) void bootstrap()
