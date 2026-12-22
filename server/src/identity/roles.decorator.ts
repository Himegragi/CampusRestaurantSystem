import { SetMetadata } from '@nestjs/common'
import type { Role } from './actor'

export const ROLES_KEY = 'roles'

// 指定允許的角色；沒有標註時，任何已登入者都可通過
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles)
