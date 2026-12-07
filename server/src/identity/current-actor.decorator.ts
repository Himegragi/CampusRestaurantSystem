import { createParamDecorator, ExecutionContext } from '@nestjs/common'
import type { Actor } from './actor'
import type { HttpRequestLike } from './cookies'

// 取得 AuthGuard 放在請求上的 Actor
export const CurrentActor = createParamDecorator((_data: unknown, ctx: ExecutionContext): Actor => {
  return ctx.switchToHttp().getRequest<HttpRequestLike>().actor as Actor
})
