import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Isolated browser fixture build. No real project URL, credentials or cloud writes.
const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
const env = { ...process.env, VITE_SUPABASE_URL: 'https://club-test.invalid',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_browser_fixture', VITE_TURNSTILE_SITE_KEY: '' };
const build = spawnSync(process.execPath, [vite, 'build', '--outDir', '.club-test-dist'], { env, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);
const preview = spawn(process.execPath, [vite, 'preview', '--outDir', '.club-test-dist', '--host', '127.0.0.1', '--port', '5183', '--strictPort'], { env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => preview.kill(signal));
preview.on('exit', code => { process.exitCode = code ?? 0; });
