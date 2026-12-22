import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common'
import type { MerchantActor } from '../identity/actor'
import { AuthGuard } from '../identity/auth.guard'
import { CurrentActor } from '../identity/current-actor.decorator'
import { Roles } from '../identity/roles.decorator'
import { notFound, validationError } from '../shared/errors'
import { MenuService } from './menu.service'
import type { MenuView, MerchantSummary, MerchantView, ProductView } from './menu.types'

// 非正整數的 :id 一律 404，讓探測編號得不到額外資訊
function parseId(raw: string): number {
  if (!/^[1-9][0-9]{0,14}$/.test(raw)) throw notFound()
  return Number(raw)
}

@Controller('admin/merchants')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class MerchantAdminController {
  constructor(private readonly menu: MenuService) {}

  @Post()
  @HttpCode(201)
  async create(@Body() body: unknown): Promise<{ merchantId: number }> {
    return { merchantId: await this.menu.createMerchant(body) }
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown): Promise<MerchantView> {
    return this.menu.updateMerchant(parseId(id), body)
  }
}

@Controller('merchant')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantSelfController {
  constructor(private readonly menu: MenuService) {}

  @Get('me')
  me(@CurrentActor() actor: MerchantActor): Promise<MerchantView> {
    return this.menu.getMerchant(actor.merchantId)
  }

  @Patch('accepting')
  setAccepting(@CurrentActor() actor: MerchantActor, @Body() body: unknown): Promise<MerchantView> {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw validationError('請求內容不正確')
    }
    return this.menu.setAccepting(actor.merchantId, (body as Record<string, unknown>).accepting)
  }
}

@Controller('merchant/products')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class ProductController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  list(@CurrentActor() actor: MerchantActor): Promise<ProductView[]> {
    return this.menu.listProducts(actor.merchantId)
  }

  @Post()
  @HttpCode(201)
  create(@CurrentActor() actor: MerchantActor, @Body() body: unknown): Promise<ProductView> {
    return this.menu.createProduct(actor.merchantId, body)
  }

  @Patch(':id')
  update(
    @CurrentActor() actor: MerchantActor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ProductView> {
    return this.menu.updateProduct(actor.merchantId, parseId(id), body)
  }
}

@Controller('merchants')
export class PublicMenuController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  listMerchants(): Promise<MerchantSummary[]> {
    return this.menu.listMerchants()
  }

  @Get(':id/menu')
  getMenu(@Param('id') id: string): Promise<MenuView> {
    return this.menu.getMenu(parseId(id))
  }
}
