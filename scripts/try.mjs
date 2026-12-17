// Runs the dashboard against a throwaway copy of the cloud on this computer, so you can try
// changes without touching real accounts or data. Everything is forgotten when it stops.
import { spawn } from 'node:child_process';

const PORT = process.env.TEST_CLOUD_PORT ?? '54321';
const env = { ...process.env, TEST_CLOUD_PORT: PORT, VITE_SUPABASE_URL: `http://127.0.0.1:${PORT}`, VITE_SUPABASE_PUBLISHABLE_KEY: 'test' };
const run = (args) => spawn(process.execPath, args, { stdio: 'inherit', env });
const children = [run(['tests/test-cloud.ts']), run(['node_modules/vite/bin/vite.js'])];
const stop = (code = 0) => {
  for (const child of children) child.kill();
  process.exit(code);
};
for (const child of children) child.on('exit', (code) => stop(code ?? 0));
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
