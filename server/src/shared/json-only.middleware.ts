import { Injectable, NestMiddleware } from '@nestjs/common'

interface Req {
  method: string
  headers: Record<string, string | string[] | undefined>
}
interface Res {
  status(code: number): { json(body: unknown): unknown }
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const JSON_TYPE = /^application\/json\s*(;|$)/i

// API 只接受 application/json，跨站表單無法送出（SDS 3.1.5）
@Injectable()
export class JsonOnlyMiddleware implements NestMiddleware {
  use(req: Req, res: Res, next: () => void): void {
    if (WRITE_METHODS.has(req.method)) {
      const type = req.headers['content-type']
      if (typeof type !== 'string' || !JSON_TYPE.test(type.trim())) {
        res.status(415).json({ code: 'UNSUPPORTED_MEDIA_TYPE', message: '只接受 JSON 請求' })
        return
      }
    }
    next()
  }
}
