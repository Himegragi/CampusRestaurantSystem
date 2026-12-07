import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common'
import { AppError, validationError } from '../shared/errors'
import type { Actor } from './actor'
import { AccountService, AccountView } from './account.service'
import { AuthGuard } from './auth.guard'
import { clearedSessionCookie, HttpRequestLike, sessionCookie } from './cookies'
import { CurrentActor } from './current-actor.decorator'
import { LoginService } from './login.service'

interface ResponseLike {
  status(code: number): unknown
  setHeader(name: string, value: string): unknown
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

@Controller('auth')
export class AuthController {
  constructor(
    private readonly login: LoginService,
    private readonly accounts: AccountService,
  ) {}

  @Post('code')
  @HttpCode(202)
  async requestCode(@Body() body: unknown, @Res({ passthrough: true }) res: ResponseLike) {
    if (!isObject(body) || typeof body.email !== 'string') throw validationError('信箱格式不正確')
    const result = await this.login.requestCode(body.email)
    if (result.kind === 'CODE_SENT') return
    res.setHeader('Retry-After', String(result.retryAfterSeconds))
    if (result.kind === 'RESEND_TOO_SOON') {
      res.status(429)
      return { code: 'RESEND_TOO_SOON', message: '請稍後再重新寄送驗證碼' }
    }
    res.status(503)
    return { code: 'EMAIL_SEND_FAILED', message: '驗證碼寄送失敗，請稍後再試' }
  }

  @Post('login')
  @HttpCode(200)
  async loginWithCode(@Body() body: unknown, @Res({ passthrough: true }) res: ResponseLike) {
    if (!isObject(body) || typeof body.email !== 'string' || typeof body.code !== 'string') {
      throw validationError('信箱或驗證碼格式不正確')
    }
    const result = await this.login.login(body.email, body.code)
    // Session 編號只放在 cookie，不放進回應主體
    res.setHeader('Set-Cookie', sessionCookie(result.sessionId))
    return { role: result.role }
  }

  @Post('logout')
  @UseGuards(AuthGuard)
  @HttpCode(204)
  async logout(@Req() req: HttpRequestLike, @Res({ passthrough: true }) res: ResponseLike): Promise<void> {
    if (req.sessionId) await this.login.logout(req.sessionId)
    res.setHeader('Set-Cookie', clearedSessionCookie())
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentActor() actor: Actor): Promise<AccountView> {
    const profile = await this.accounts.getProfile(actor.accountId)
    if (!profile) throw new AppError(401, 'UNAUTHENTICATED', '請先登入')
    return profile
  }
}
