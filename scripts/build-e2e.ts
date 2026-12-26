// npm run e2e 的准备：扩展的测试构建（.output/chrome-mv3-e2e）和引擎测试页（.output/e2e-harness）互不依赖，同时跑。
// 哪个失败就把它的输出打出来，整个命令失败。
import { spawn } from 'node:child_process';

const builds = [
  ['node_modules/wxt/bin/wxt.mjs', 'build', '--mode', 'e2e'],
  ['node_modules/vite/bin/vite.js', 'build', '-c', 'tests/e2e/harness/vite.config.ts'],
];

function run(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', (err) => {
      console.error(`[autofill] ${args.join(' ')}: ${err.message}`);
      resolve(false);
    });
    child.on('close', (code) => {
      if (code !== 0) console.error(`[autofill] ${args.join(' ')} failed\n${output}`);
      resolve(code === 0);
    });
  });
}

const results = await Promise.all(builds.map(run));
if (results.includes(false)) process.exitCode = 1;
else console.log('[autofill] e2e builds ready');
