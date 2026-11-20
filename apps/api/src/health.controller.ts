import { Controller, Get, Inject } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { Public } from './auth/current';
import { DB } from './db/database';

@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}

  @Get()
  async check() {
    await sql`select 1`.execute(this.db);
    return { status: 'ok', db: 'ok' };
  }
}
