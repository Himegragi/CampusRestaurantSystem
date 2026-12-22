import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// NFR-001：使用者輸入的文字（商品名稱、備註、原因）一律以純文字顯示
const root = path.resolve(__dirname)
const self = path.basename(__filename)

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

describe('NFR-001', () => {
  it('web/src 不使用 dangerouslySetInnerHTML', () => {
    const offenders = walk(root)
      .filter((f) => /\.(tsx?|jsx?|html)$/.test(f) && path.basename(f) !== self)
      .filter((f) => readFileSync(f, 'utf8').includes('dangerouslySetInnerHTML'))
    expect(offenders).toEqual([])
  })
})
