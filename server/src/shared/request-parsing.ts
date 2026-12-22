export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export const parseId = (v: string): number | null => (/^[1-9]\d{0,14}$/.test(v) ? Number(v) : null)
