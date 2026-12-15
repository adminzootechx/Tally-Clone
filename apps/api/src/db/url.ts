type Env = Record<string, string | undefined>;

/**
 * The URL the API connects with, always as bahi_app. Hosted databases hand out an owner URL, and an owner can bypass
 * row-level security, so its user is swapped for bahi_app. Undefined when that can't be done.
 */
export function appDatabaseUrl(env: Env): string | undefined {
  if (!env.DATABASE_URL) return undefined;
  const u = new URL(env.DATABASE_URL);
  if (u.username === 'bahi_app') return env.DATABASE_URL;
  if (!env.BAHI_APP_PASSWORD) return undefined;
  u.username = 'bahi_app';
  u.password = encodeURIComponent(env.BAHI_APP_PASSWORD);
  return u.toString();
}

/** The owner's direct (unpooled) URL, for migrations only. */
export const migratorDatabaseUrl = (env: Env): string | undefined =>
  env.DATABASE_URL_MIGRATOR || env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING || undefined;
