import { Module } from '@nestjs/common'
import { IdentityModule } from '../identity/identity.module'
import {
  MerchantAdminController,
  MerchantSelfController,
  ProductController,
  PublicMenuController,
} from './menu.controllers'
import { MENU_FOR_ORDERS } from './menu-for-orders'
import { MenuService } from './menu.service'
import { MerchantRepository } from './merchant.repository'
import { ProductRepository } from './product.repository'
import { StockReservation } from './stock-reservation'

@Module({
  imports: [IdentityModule],
  controllers: [MerchantAdminController, MerchantSelfController, ProductController, PublicMenuController],
  providers: [
    MenuService,
    MerchantRepository,
    ProductRepository,
    StockReservation,
    { provide: MENU_FOR_ORDERS, useExisting: StockReservation },
  ],
  exports: [MerchantRepository, ProductRepository, MENU_FOR_ORDERS],
})
export class MenuModule {}
