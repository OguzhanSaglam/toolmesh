import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { context } from 'esbuild';

const outdir = 'apps/web/dist';
rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });
cpSync('apps/web/public', outdir, { recursive: true });
const build = await context({
  entryPoints: { app: 'apps/web/src/main.ts' },
  outdir,
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  loader: { '.woff2': 'file', '.woff': 'file' },
  assetNames: 'fonts/[name]-[hash]',
  logLevel: 'info',
});
if (process.argv.includes('--watch')) await build.watch();
else {
  await build.rebuild();
  await build.dispose();
}
