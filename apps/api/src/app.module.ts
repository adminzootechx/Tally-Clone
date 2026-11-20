import { INestApplication, Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { EnvelopeFilter } from './common/envelope.filter';
import { EnvelopeInterceptor } from './common/envelope.interceptor';
import { DatabaseModule } from './db/database';
import { HealthController } from './health.controller';

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: EnvelopeFilter },
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
  ],
})
export class AppModule {}

/** Shared by main.ts and test helpers so both boot identically. */
export function configure(app: INestApplication) {
  app.setGlobalPrefix('api/v1');
}
