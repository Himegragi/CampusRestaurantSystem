import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common'
import { validationError } from '../shared/errors'
import { AccountService, AccountView } from './account.service'
import { AuthGuard } from './auth.guard'
import { Roles } from './roles.decorator'

@Controller('admin/accounts')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AccountAdminController {
  constructor(private readonly accounts: AccountService) {}

  @Get()
  list(): Promise<AccountView[]> {
    return this.accounts.listAccounts()
  }

  @Post()
  @HttpCode(201)
  async create(@Body() body: unknown): Promise<{ accountId: number }> {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw validationError('請求內容不正確')
    }
    const { email, role, merchantId } = body as Record<string, unknown>
    if (typeof email !== 'string') throw validationError('信箱格式不正確')
    if (role !== 'MERCHANT' && role !== 'ADMIN') throw validationError('角色只能是商家或管理員')
    if (merchantId !== undefined && merchantId !== null && typeof merchantId !== 'number') {
      throw validationError('商家編號必須是整數')
    }
    const accountId = await this.accounts.createAccount({
      email,
      role,
      merchantId: merchantId ?? undefined,
    })
    return { accountId }
  }
}
