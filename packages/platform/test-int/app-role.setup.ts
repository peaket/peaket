// 네 서비스 통합 시험의 공용 준비(vitest.integration.config.mjs의 setupFiles). 시험 파일마다 한 번, 그 파일보다 먼저 돈다.
// 하는 일은 app-role-connection.ts에, 아직 앱 역할로 돌지 못하는 파일은 app-role-pending.ts에 있다.
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect } from 'vitest';
import { installAppRole } from './app-role-connection.js';
import { PENDING } from './app-role-pending.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const testPath = expect.getState().testPath;
if (!testPath) throw new Error('시험 파일의 경로를 알 수 없다(PENDING 목록과 견줄 수 없다)');
const file = relative(ROOT, testPath).replaceAll('\\', '/');

const hook = installAppRole({ pending: file in PENDING });
afterAll(() => {
  if (process.env.PEAKET_APP_ROLE_REPORT) console.log(`[app-role] ${file} ${JSON.stringify({ pending: PENDING[file] ?? null, ...hook.report() })}`);
  hook.uninstall();
});
