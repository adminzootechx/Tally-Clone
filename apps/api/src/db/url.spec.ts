import { appDatabaseUrl, migratorDatabaseUrl } from './url';

describe('database URLs', () => {
  it('never lets the API connect as the database owner', () => {
    const DATABASE_URL = 'postgresql://neondb_owner:secret@h.example/db?sslmode=require';
    expect(appDatabaseUrl({ DATABASE_URL })).toBeUndefined();
    expect(appDatabaseUrl({ DATABASE_URL, BAHI_APP_PASSWORD: 'p@ss/1' })).toBe('postgresql://bahi_app:p%40ss%2F1@h.example/db?sslmode=require');
    expect(appDatabaseUrl({ DATABASE_URL: 'postgres://bahi_app:x@localhost/b' })).toBe('postgres://bahi_app:x@localhost/b');
    expect(appDatabaseUrl({})).toBeUndefined();
  });
  it('migrates over the direct connection', () => {
    expect(migratorDatabaseUrl({ DATABASE_URL: 'a', DATABASE_URL_UNPOOLED: 'b' })).toBe('b');
    expect(migratorDatabaseUrl({ DATABASE_URL: 'a' })).toBeUndefined();
  });
});
