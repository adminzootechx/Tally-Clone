import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';

// Tables are added to this interface by later tasks.
export interface DB {}
export const DB = 'DB';

@Global()
@Module({
  providers: [
    {
      provide: DB,
      useFactory: () => {
        const pool = new Pool({ connectionString: process.env.DATABASE_URL });
        pool.on('error', (e) => console.error('pg pool error', e));
        return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
      },
    },
  ],
  exports: [DB],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Kysely<DB>) {}
  onApplicationShutdown() {
    return this.db.destroy();
  }
}
