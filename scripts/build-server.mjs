import { build } from 'esbuild';

await build({
  entryPoints: {
    api: 'apps/api/src/main.ts',
    cli: 'apps/api/src/cli.ts',
    worker: 'apps/worker/src/main.ts',
    demo: 'apps/demo-provider/src/main.ts',
  },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['pg-native'],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'info',
});
