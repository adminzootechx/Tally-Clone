import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { IncomingMessage, ServerResponse } from 'http';
import { AppModule, configure } from './app.module';
import { appDatabaseUrl } from './db/url';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let ready: Promise<Handler> | undefined;

async function start(): Promise<Handler> {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
  configure(app);
  await app.init();
  return app.getHttpAdapter().getInstance();
}

/** The API as one Vercel Function. The app is built once per instance and shared by its requests. */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const url = appDatabaseUrl(process.env);
  if (!url) {
    res.writeHead(503, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ error: { code: 'NOT_CONFIGURED', message: 'FileIt is not connected to its database yet.' } }));
    return;
  }
  process.env.DATABASE_URL = url;
  process.env.PG_POOL_MAX ??= '5';
  try {
    ready ??= start();
    (await ready)(req, res);
  } catch (e) {
    ready = undefined; // try again on the next request
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } }));
  }
}
