import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common'
import type { MerchantActor } from '../identity/actor'
import { AuthGuard } from '../identity/auth.guard'
import { CurrentActor } from '../identity/current-actor.decorator'
import { Roles } from '../identity/roles.decorator'
import { notFound, validationError } from '../shared/errors'
import { ORDER_ACTIONS, type OrderAction } from './order-state-machine'
import { ORDER_STATUSES, type OrderStatus } from './order-status'
import { OrderService, type OrderCommand } from './order.service'
import type { MerchantOrderView } from './order.types'
import { parseExpectedStatus, parseId } from './student-order.controller'
import { isObject } from '../shared/request-parsing'

const DEFAULT_STATUSES: OrderStatus[] = ['PENDING_ACCEPTANCE', 'PREPARING', 'READY_FOR_PICKUP']

// status 可重複出現（?status=A&status=B），也可用逗號分隔（?status=A,B）
function parseStatuses(raw: unknown): OrderStatus[] {
  if (raw === undefined) return DEFAULT_STATUSES
  const parts = Array.isArray(raw) ? raw : [raw]
  const out = new Set<OrderStatus>()
  for (const part of parts) {
    if (typeof part !== 'string') throw validationError('status 不正確')
    for (const s of part.split(',')) {
      if (!(ORDER_STATUSES as readonly string[]).includes(s)) throw validationError(`不認得的訂單狀態：${s}`)
      out.add(s as OrderStatus)
    }
  }
  return [...out]
}

function parseReason(body: unknown): string {
  const reason = isObject(body) ? body.reason : undefined
  const trimmed = typeof reason === 'string' ? reason.trim() : ''
  if (trimmed.length === 0 || [...trimmed].length > 100) throw validationError('原因必填，長度 1～100 字')
  return trimmed
}

@Controller('merchant/orders')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantOrderController {
  constructor(private readonly orders: OrderService) {}

  @Get()
  list(@CurrentActor() actor: MerchantActor, @Query('status') status?: unknown): Promise<MerchantOrderView[]> {
    return this.orders.listForMerchant(actor, parseStatuses(status))
  }

  @Post(':id/:action')
  @HttpCode(200)
  async act(
    @CurrentActor() actor: MerchantActor,
    @Param('id') idParam: string,
    @Param('action') actionParam: string,
    @Body() body: unknown,
  ): Promise<MerchantOrderView> {
    const id = parseId(idParam)
    if (id === null || !(ORDER_ACTIONS as readonly string[]).includes(actionParam)) throw notFound('找不到訂單')
    const action = actionParam as OrderAction
    const command: OrderCommand = { action, expectedStatus: parseExpectedStatus(body) }
    if (action === 'reject' || action === 'cancel') command.reason = parseReason(body)
    if (action === 'complete') {
      const code = (body as Record<string, unknown>).pickupCode
      if (typeof code !== 'string') throw validationError('pickupCode 必填')
      command.pickupCode = code
    }
    return (await this.orders.applyCommand(actor, id, command)) as MerchantOrderView
  }
}
