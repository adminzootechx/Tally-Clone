// Runs after the web build, on Vercel only. Packs the website and the API into one deployment (Build Output API v3):
// static files plus a single Node function that answers /api/*. Elsewhere it does nothing unless given --force.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

if (!process.env.VERCEL && !process.argv.includes('--force')) process.exit(0);
const root = resolve(import.meta.dirname, '..'), api = join(root, 'apps/api');
const need = createRequire(join(api, 'package.json'));
const ts = need('typescript'), esbuild = need('esbuild');

// Only production deployments touch the production database. A failed migration stops the deployment.
if (process.env.VERCEL_ENV === 'production') {
  const url = process.env.DATABASE_URL_MIGRATOR || process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING;
  if (url && process.env.BAHI_APP_PASSWORD) {
    console.log('Applying database migrations');
    execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', 'src/db/migrate-cli.ts'], { cwd: api, stdio: 'inherit', env: { ...process.env, DATABASE_URL_MIGRATOR: url } });
  } else console.log('No database configured: skipping migrations. The API will answer 503 until it is.');
}

// INIT_CWD is where the build was started: the Vercel project's root directory.
const out = join(process.env.INIT_CWD || process.cwd(), '.vercel/output'), fn = join(out, 'functions/api.func');
rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });
cpSync(join(root, 'apps/web/dist'), join(out, 'static'), { recursive: true });

await esbuild.build({
  entryPoints: [join(api, 'src/vercel.ts')], outfile: join(fn, 'index.js'), bundle: true, platform: 'node', target: 'node22', format: 'cjs',
  keepNames: true, logLevel: 'warning',
  // argon2 is native code. The rest are optional Nest add-ons it looks for and does without.
  external: ['argon2', 'pg-native', '@nestjs/microservices', '@nestjs/microservices/*', '@nestjs/websockets', '@nestjs/websockets/*', 'class-validator', 'class-transformer', 'class-transformer/*'],
  plugins: [{
    name: 'decorator-metadata', // Nest injects by emitted type metadata, which esbuild does not write
    setup: (b) => b.onLoad({ filter: /apps\/api\/src\/.*\.ts$/ }, ({ path }) => ({
      loader: 'js',
      contents: ts.transpileModule(readFileSync(path, 'utf8'), { fileName: path, compilerOptions: { target: 'ES2022', module: 'CommonJS', experimentalDecorators: true, emitDecoratorMetadata: true, esModuleInterop: true } }).outputText,
    })),
  }],
});

// argon2 with what it needs at run time, including its prebuilt binaries.
const copied = new Set();
const copy = (name, from) => {
  if (copied.has(name)) return;
  copied.add(name);
  let dir = from;
  while (!existsSync(join(dir, 'node_modules', name))) { const up = dirname(dir); if (up === dir) throw new Error(`${name} not found`); dir = up; }
  const src = realpathSync(join(dir, 'node_modules', name));
  cpSync(src, join(fn, 'node_modules', name), { recursive: true, dereference: true, filter: (p) => !p.slice(src.length).includes('node_modules') });
  for (const d of Object.keys(JSON.parse(readFileSync(join(src, 'package.json'), 'utf8')).dependencies ?? {})) if (d !== 'cross-env') copy(d, src);
};
copy('argon2', api);

const json = (p, v) => writeFileSync(p, JSON.stringify(v, null, 2));
json(join(fn, 'package.json'), { type: 'commonjs' });
json(join(fn, '.vc-config.json'), { runtime: 'nodejs22.x', handler: 'index.js', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: true, regions: ['bom1'], maxDuration: 60 });
json(join(out, 'config.json'), { version: 3,
  // 02:30 UTC is 8 in the morning in India. Vercel sends CRON_SECRET with it.
  crons: [{ path: '/api/v1/jobs/bank-mail', schedule: '30 2 * * *' }], routes: [
  { src: '/assets/(.*)', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
  { handle: 'filesystem' },
  { src: '/api/(.*)', dest: '/api' },
] });
console.log(`Packed website and API into ${out}`);
