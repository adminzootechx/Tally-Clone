// Hard-set (never ??=): an exported dev/prod URL must not leak into tests.
process.env.DATABASE_URL = 'postgres://bahi_app:bahi_app_dev@localhost:54329/bahi_test';
process.env.DATABASE_URL_MIGRATOR = 'postgres://postgres:postgres@localhost:54329/bahi_test';
process.env.BAHI_APP_PASSWORD = 'bahi_app_dev';
process.env.PG_POOL_MAX = '25';
