import { Global, Module } from '@nestjs/common'
import { CLOCK, SystemClock } from './clock'
import { Db } from './db'

@Global()
@Module({
  providers: [{ provide: CLOCK, useClass: SystemClock }, Db],
  exports: [CLOCK, Db],
})
export class SharedModule {}
