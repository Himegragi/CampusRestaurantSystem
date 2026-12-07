import { Module } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'
import { HealthModule } from './health/health.module'
import { IdentityModule } from './identity/identity.module'
import { AllExceptionsFilter } from './shared/errors'
import { SharedModule } from './shared/shared.module'

// 錯誤格式在模組註冊，測試用的 app 只要匯入 AppModule 就會套用
@Module({
  imports: [SharedModule, IdentityModule, HealthModule],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
