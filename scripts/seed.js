import { spawnSync } from 'node:child_process';

const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const result = spawnSync(npxCmd, ['prisma', 'db', 'seed'], {
  stdio: 'inherit',
  env: process.env,
});

process.exit(result.status ?? 1);
