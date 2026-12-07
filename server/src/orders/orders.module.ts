import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common'
import { IdentityModule } from '../identity/identity.module'
import { MenuModule } from '../menu/menu.module'
import { MerchantOrderController } from './merchant-order.controller'
import { NoStoreMiddleware } from './no-store.middleware'
import { OrderRepository } from './order.repository'
import { OrderService } from './order.service'
import { PickupCodeGenerator } from './pickup-code.generator'
import { StudentOrderController } from './student-order.controller'
import { SubmissionLog } from './submission-log'

@Module({
  imports: [IdentityModule, MenuModule],
  controllers: [StudentOrderController, MerchantOrderController],
  providers: [OrderService, OrderRepository, PickupCodeGenerator, SubmissionLog],
  exports: [OrderService, OrderRepository],
})
export class OrdersModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(NoStoreMiddleware)
      .forRoutes({ path: 'orders/by-submission/:key', method: RequestMethod.ALL })
  }
}
