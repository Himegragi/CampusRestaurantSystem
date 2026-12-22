import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { CLOCK, Clock } from '../shared/clock'
import { forbidden, unauthenticated } from '../shared/errors'
import type { Role } from './actor'
import { HttpRequestLike, readCookie, SESSION_COOKIE } from './cookies'
import { ROLES_KEY } from './roles.decorator'
import { SessionStore } from './session.store'

// 角色只從 Session 讀取，不採信請求內容（SDS 3.1.5）
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionStore,
    private readonly reflector: Reflector,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<HttpRequestLike>()
    const sid = readCookie(req, SESSION_COOKIE)
    const actor = sid ? await this.sessions.resolve(sid, this.clock.now()) : null
    if (!actor) throw unauthenticated()
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (roles && roles.length > 0 && !roles.includes(actor.role)) throw forbidden()
    req.actor = actor
    req.sessionId = sid
    return true
  }
}
