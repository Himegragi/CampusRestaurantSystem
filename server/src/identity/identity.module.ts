import { Module } from '@nestjs/common'
import { AccountAdminController } from './account-admin.controller'
import { AccountService } from './account.service'
import { AuthController } from './auth.controller'
import { AuthGuard } from './auth.guard'
import { CodeHasher } from './code-hasher'
import { EMAIL_SENDER, MailpitEmailSender } from './email-sender'
import { LoginCodeRepository } from './login-code.repository'
import { LoginService } from './login.service'
import { SessionStore } from './session.store'

// 其他模組使用 @UseGuards(AuthGuard)、@Roles() 時匯入本模組即可
@Module({
  controllers: [AuthController, AccountAdminController],
  providers: [
    LoginCodeRepository,
    SessionStore,
    AccountService,
    CodeHasher,
    LoginService,
    AuthGuard,
    { provide: EMAIL_SENDER, useClass: MailpitEmailSender },
  ],
  exports: [LoginCodeRepository, SessionStore, AccountService, CodeHasher, LoginService, AuthGuard, EMAIL_SENDER],
})
export class IdentityModule {}
