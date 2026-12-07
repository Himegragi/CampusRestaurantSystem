import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common'

// 只需要 status/json，避免額外依賴 express 型別
type JsonResponse = { status(code: number): { json(body: unknown): unknown } }

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export const validationError = (message: string, details?: unknown) =>
  new AppError(400, 'VALIDATION_ERROR', message, details)
export const unauthenticated = (message = '請先登入') =>
  new AppError(401, 'UNAUTHENTICATED', message)
export const forbidden = (message = '沒有權限執行此操作') =>
  new AppError(403, 'FORBIDDEN', message)
export const notFound = (message = '找不到資源') => new AppError(404, 'NOT_FOUND', message)
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details)

const httpMap: Record<number, [string, string]> = {
  400: ['VALIDATION_ERROR', '請求內容不正確'],
  401: ['UNAUTHENTICATED', '請先登入'],
  403: ['FORBIDDEN', '沒有權限執行此操作'],
  404: ['NOT_FOUND', '找不到資源'],
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name)

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<JsonResponse>()
    let status = 500
    let body: { code: string; message: string; details?: unknown }

    if (exception instanceof AppError) {
      status = exception.status
      body = { code: exception.code, message: exception.message, details: exception.details }
    } else if (exception instanceof HttpException) {
      status = exception.getStatus()
      const [code, message] = httpMap[status] ?? [`HTTP_${status}`, '請求失敗']
      body = { code, message }
    } else {
      this.logger.error(
        exception instanceof Error ? (exception.stack ?? exception.message) : String(exception),
      )
      body = { code: 'INTERNAL_ERROR', message: '系統發生錯誤，請稍後再試' }
    }

    if (body.details === undefined) delete body.details
    res.status(status).json(body)
  }
}
