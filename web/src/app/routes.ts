import { adminRoutes } from '../admin/routes'
import { merchantRoutes } from '../merchant/routes'
import { studentRoutes } from '../student/routes'
import type { RouteDef } from './router'

export const allRoutes: RouteDef[] = [...studentRoutes, ...merchantRoutes, ...adminRoutes]
