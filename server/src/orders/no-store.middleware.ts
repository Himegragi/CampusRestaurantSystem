import { Injectable, NestMiddleware } from '@nestjs/common'

interface Res {
  setHeader(name: string, value: string): unknown
}

// 綁在查證端點的路徑上，在守衛之前執行，所以 401、403、400、404 也會帶標頭
@Injectable()
export class NoStoreMiddleware implements NestMiddleware {
  use(_req: unknown, res: Res, next: () => void): void {
    res.setHeader('Cache-Control', 'no-store')
    next()
  }
}
