import {
  Body,
  Controller,
  Get,
  HttpCode,
  Headers,
  HttpException,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common'
import type { StudentActor } from '../identity/actor'
import { AuthGuard } from '../identity/auth.guard'
import { CurrentActor } from '../identity/current-actor.decorator'
import { Roles } from '../identity/roles.decorator'
import { AppError, notFound, validationError } from '../shared/errors'
import type { OrderView } from './order.types'
import { ORDER_STATUSES, type OrderStatus } from './order-status'
import { OrderService, type SubmitLine, type SubmitOrderRequest } from './order.service'
import { SubmissionLog, type SubmissionLogEntry } from './submission-log'

interface ResponseLike {
  status(code: number): unknown
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isPositiveInt = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0
const parseUuid = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : null)
export const parseId = (v: string): number | null => (/^[1-9]\d{0,14}$/.test(v) ? Number(v) : null)

function parseSubmitBody(body: unknown): SubmitOrderRequest {
  if (!isObject(body)) throw validationError('請求內容不正確')
  if (!isPositiveInt(body.merchantId)) throw validationError('商家編號不正確')
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 20) {
    throw validationError('明細必須為 1～20 筆')
  }
  const lines: SubmitLine[] = body.lines.map((raw: unknown, i: number) => {
    const at = `第 ${i + 1} 筆`
    if (!isObject(raw)) throw validationError(`${at}明細不正確`)
    if (!isPositiveInt(raw.productId)) throw validationError(`${at}商品編號不正確`)
    if (!Number.isInteger(raw.quantity) || (raw.quantity as number) < 1 || (raw.quantity as number) > 20) {
      throw validationError(`${at}數量必須是 1～20 的整數`)
    }
    const note = raw.note ?? ''
    if (typeof note !== 'string' || [...note].length > 100) throw validationError(`${at}備註不可超過 100 字`)
    if (typeof raw.expectedName !== 'string' || raw.expectedName.length === 0) {
      throw validationError(`${at}缺少商品名稱`)
    }
    if (!Number.isSafeInteger(raw.expectedUnitPrice)) throw validationError(`${at}單價不正確`)
    return {
      productId: raw.productId,
      quantity: raw.quantity as number,
      note,
      expectedName: raw.expectedName,
      expectedUnitPrice: raw.expectedUnitPrice as number,
    }
  })
  return { merchantId: body.merchantId, lines }
}

const REJECTION_MESSAGES = {
  MERCHANT_NOT_ACCEPTING: '商家目前不接單',
  PRODUCT_UNAVAILABLE: '商品已下架或不存在',
  PRICE_CHANGED: '商品名稱或價格已變動',
  INSUFFICIENT_STOCK: '可用量不足',
} as const

// 日誌的錯誤碼：5xx 一律記 INTERNAL_ERROR，其他沿用原本的錯誤碼
function logged(status: number, code: string): { status: number; code: string } {
  if (status >= 500) return { status, code: 'INTERNAL_ERROR' }
  return { status, code }
}

// Nest 內建例外沒有本系統的錯誤碼：400 記 VALIDATION_ERROR，其他記 HTTP_<狀態碼>
function httpExceptionCode(status: number): string {
  if (status === 400) return 'VALIDATION_ERROR'
  return `HTTP_${status}`
}

// 把例外轉成日誌用的狀態碼與錯誤碼
function describeError(err: unknown): { status: number; code: string } {
  if (err instanceof AppError) return logged(err.status, err.code)
  if (err instanceof HttpException) {
    const status = err.getStatus()
    return logged(status, httpExceptionCode(status))
  }
  return logged(500, 'INTERNAL_ERROR')
}

@Controller('orders')
@UseGuards(AuthGuard)
@Roles('STUDENT')
export class StudentOrderController {
  constructor(
    private readonly orders: OrderService,
    private readonly submissionLog: SubmissionLog,
  ) {}

  // 日誌寫在 finally：驗證失敗、業務拒絕與任何例外都會留下一行。
  // 守衛的 401/403 發生在進入此方法之前，不記錄（沒有學生身分可記）。
  @Post()
  async submit(
    @CurrentActor() actor: StudentActor,
    @Headers('idempotency-key') keyHeader: unknown,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: ResponseLike,
  ) {
    const entry: SubmissionLogEntry = {
      time: new Date().toISOString(),
      studentId: actor.accountId,
      merchantId: isObject(body) && isPositiveInt(body.merchantId) ? body.merchantId : null,
      submissionKey: parseUuid(keyHeader),
      status: 500,
      orderId: null,
      code: null,
    }
    try {
      const key = parseUuid(keyHeader)
      if (!key) throw validationError('Idempotency-Key 必須是 UUID')
      const request = parseSubmitBody(body)
      const result = await this.orders.submitOrder(actor, key, request)
      if (result.kind === 'REJECTED') {
        const { code, products } = result.reason
        entry.status = 409
        entry.code = code
        res.status(409)
        return {
          code,
          message: REJECTION_MESSAGES[code],
          ...(code === 'MERCHANT_NOT_ACCEPTING' ? {} : { details: products }),
        }
      }
      entry.status = result.kind === 'CREATED' ? 201 : 200
      entry.orderId = result.order.id
      res.status(entry.status)
      return result.order
    } catch (err) {
      const d = describeError(err)
      entry.status = d.status
      entry.code = d.code
      throw err
    } finally {
      this.submissionLog.record(entry)
    }
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@CurrentActor() actor: StudentActor, @Param('id') idParam: string, @Body() body: unknown): Promise<OrderView> {
    const id = parseId(idParam)
    if (id === null) throw notFound('找不到訂單')
    const expectedStatus = parseExpectedStatus(body)
    return (await this.orders.applyCommand(actor, id, { action: 'cancel', expectedStatus })) as OrderView
  }

  @Get('by-submission/:key')
  async getBySubmission(@CurrentActor() actor: StudentActor, @Param('key') key: string): Promise<OrderView> {
    const uuid = parseUuid(key)
    if (!uuid) throw validationError('送單識別必須是 UUID')
    const order = await this.orders.getBySubmission(actor, uuid)
    if (!order) throw notFound('尚未查到訂單')
    return order
  }

  @Get()
  list(@CurrentActor() actor: StudentActor, @Query('page') page?: unknown): Promise<OrderView[]> {
    let n = 1
    if (page !== undefined) {
      if (typeof page !== 'string' || !/^[1-9]\d{0,8}$/.test(page)) throw validationError('page 必須是正整數')
      n = Number(page)
    }
    return this.orders.listForStudent(actor, n)
  }

  @Get(':id')
  async get(@CurrentActor() actor: StudentActor, @Param('id') idParam: string): Promise<OrderView> {
    const id = parseId(idParam)
    const order = id === null ? null : await this.orders.getForStudent(actor, id)
    if (!order) throw notFound('找不到訂單')
    return order
  }
}

export function parseExpectedStatus(body: unknown): OrderStatus {
  if (!isObject(body)) throw validationError('請求內容不正確')
  const v = body.expectedStatus
  if (typeof v !== 'string' || !(ORDER_STATUSES as readonly string[]).includes(v)) {
    throw validationError('expectedStatus 必填，且必須是有效的訂單狀態')
  }
  return v as OrderStatus
}
