import { Injectable } from '@nestjs/common'
import { randomInt } from 'node:crypto'

@Injectable()
export class PickupCodeGenerator {
  // 4 位數字，保留前導 0
  generate(): string {
    return String(randomInt(0, 10000)).padStart(4, '0')
  }
}
