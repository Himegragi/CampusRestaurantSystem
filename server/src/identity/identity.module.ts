import { Module } from '@nestjs/common'
import { AccountService } from './account.service'
import { CodeHasher } from './code-hasher'
import { EMAIL_SENDER, MailpitEmailSender } from './email-sender'
import { LoginCodeRepository } from './login-code.repository'
import { SessionStore } from './session.store'

@Module({
  providers: [
    LoginCodeRepository,
    SessionStore,
    AccountService,
    CodeHasher,
    { provide: EMAIL_SENDER, useClass: MailpitEmailSender },
  ],
  exports: [LoginCodeRepository, SessionStore, AccountService, CodeHasher, EMAIL_SENDER],
})
export class IdentityModule {}
