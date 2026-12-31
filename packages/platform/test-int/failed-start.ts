// 시작하다 실패한 서비스가 연 것을 모두 닫는지 보는 도우미(FIX-server-defects-2-2026-12-28). 빌드한 dist/start.js를 자식 프로세스에서 부르고
// 오류를 받은 뒤에는 아무것도 하지 않는다. 연결이나 타이머가 하나라도 남으면 프로세스가 끝나지 않으므로, 스스로 끝나는지가 곧 답이다.
// dist/main.js를 띄우면 안 된다: 최상위 await의 오류가 남은 것과 상관없이 프로세스를 끝낸다.
import { execFileSync, spawn } from 'node:child_process';
import { type AddressInfo, createServer, type Server } from 'node:net';

/** 남은 것이 있어 끝나지 않는다고 보는 시간. 바쁜 PC에서 모듈을 읽는 시간은 세지 않는다 */
const LEFT_OPEN_AFTER_MS = 30_000;

const CHILD = `
  const { start } = await import('./dist/start.js');
  try {
    await start({ env: process.env, onFatal: () => {} });
    console.log('RESULT ' + JSON.stringify({ started: true }));
    process.exit(0);
  } catch (e) {
    console.log('RESULT ' + JSON.stringify({ started: false, error: String(e?.message ?? e) }));
    setTimeout(() => {
      console.log('LEFT_OPEN ' + JSON.stringify(process.getActiveResourcesInfo()));
      process.exit(1);
    }, ${LEFT_OPEN_AFTER_MS}).unref();
  }
`;

export interface FailedStart {
  readonly started: boolean;
  readonly error?: string;
  /** 스스로 끝나지 못했을 때 남아 있던 것의 종류. 스스로 끝났으면 비어 있다 */
  readonly leftOpen: readonly string[];
}

/** 자식이 열려고 할 포트를 먼저 쥔다 */
export async function holdPort(): Promise<{ port: number; release(): Promise<void> }> {
  const server: Server = createServer();
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, release: () => new Promise((resolve) => server.close(() => resolve())) };
}

/** 지난 빌드를 돌리지 않게 먼저 빌드한다 */
export function buildService(serviceDir: string): void {
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { cwd: serviceDir, stdio: ['ignore', 'pipe', 'inherit'] });
}

export async function failedStart(serviceDir: string, env: Readonly<Record<string, string>>): Promise<FailedStart> {
  const { NODE_OPTIONS: _options, ...parent } = process.env;
  const child = spawn(process.execPath, ['--input-type=module', '-e', CHILD], { cwd: serviceDir, env: { ...parent, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (d) => (output += String(d)));
  child.stderr.on('data', (d) => (output += String(d)));
  await new Promise<void>((resolve) => child.once('close', () => resolve()));
  const line = (name: string): string | undefined => output.split('\n').find((l) => l.startsWith(`${name} `))?.slice(name.length + 1);
  const result = line('RESULT');
  if (result === undefined) throw new Error(`시작 결과를 받지 못했다:\n${output.slice(-3_000)}`);
  return { ...(JSON.parse(result) as { started: boolean; error?: string }), leftOpen: JSON.parse(line('LEFT_OPEN') ?? '[]') as string[] };
}
