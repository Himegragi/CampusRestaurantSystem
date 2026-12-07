import { Module } from '@nestjs/common'
import { IdentityModule } from '../identity/identity.module'
import {
  MerchantAdminController,
  MerchantSelfController,
  ProductController,
  PublicMenuController,
} from './menu.controllers'
import { MenuService } from './menu.service'
import { MerchantRepository } from './merchant.repository'
import { ProductRepository } from './product.repository'

@Module({
  imports: [IdentityModule],
  controllers: [MerchantAdminController, MerchantSelfController, ProductController, PublicMenuController],
  providers: [MenuService, MerchantRepository, ProductRepository],
  exports: [MerchantRepository, ProductRepository],
})
export class MenuModule {}
