#!/usr/bin/env node
// 데모 승인자 도우미(로컬 전용, ADR-0095 결정 4, C-T47 ②). 콘솔의 데모 막대가 부르면 두 번째 총괄 책임자로 로그인·재인증(비밀번호, 인증 앱, 소프트웨어 패스키)한 뒤
// 사람이 쓰는 것과 같은 승인 API를 부른다. 공개 API만 쓰고 서버의 검사(요청자가 아닌가, 역할, 재인증, 기한)를 건너뛰지 않는다.
// 쓰는 법: node tools/local/demo-approver.mjs --server-root <로컬 서버를 켠 폴더> [--port 4020]
//   콘솔은 PEAKET_CONSOLE_DEMO=1과 PEAKET_DEMO_APPROVER_TARGET=http://127.0.0.1:4020으로 켠다(apps/README.md).
import { createServer } from 'node:http';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const APPROVER = 'second-commander';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 1_024;

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > MAX_BODY) return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * @param {{ consoleOrigin: string, approve: (commandId: string) => Promise<{ status: number, title?: string }> }} o
 */
export function createDemoApprover({ consoleOrigin, approve }) {
  // 같은 인증 앱 코드는 한 번만 쓸 수 있어 한 번에 하나씩 한다
  let isBusy = false;
  return createServer(async (req, res) => {
    const answer = (status, body = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST' || req.url !== '/demo/approvals') return answer(404);
    // 다른 사이트가 이 PC의 포트로 승인을 부르지 못하게 한다
    if (req.headers.origin !== consoleOrigin || !String(req.headers['content-type']).startsWith('application/json')) return answer(403, { title: '콘솔 화면에서만 부를 수 있습니다' });
    const body = await readBody(req);
    if (typeof body?.commandId !== 'string' || !UUID.test(body.commandId)) return answer(400, { title: '명령을 고른 뒤 다시 눌러 주세요' });
    if (isBusy) return answer(409, { title: '데모 승인자가 다른 명령을 승인하고 있습니다. 잠시 뒤 다시 눌러 주세요' });
    isBusy = true;
    try {
      const { status, title } = await approve(body.commandId);
      return answer(status, title ? { title } : {});
    } catch (e) {
      // 글에 주소나 계정이 들 수 있어 이름만 남긴다
      console.error(`데모 승인이 실패했습니다: ${e instanceof Error ? e.name : 'unknown'}`);
      return answer(502, { title: '데모 승인자로 로그인하거나 다시 인증하지 못했습니다. 로컬 서버가 켜져 있는지 확인해 주세요' });
    } finally {
      isBusy = false;
    }
  });
}

/** 실제 로컬 서버에 승인자로 들어가 승인하고 나온다 */
async function approverFor(serverRoot) {
  const [{ openStage }, { loginAdmin, reauthAdmin, signOutAdmin }] = await Promise.all([import('./flows/lib/stage.mjs'), import('./flows/lib/admin.mjs')]);
  const stage = openStage(serverRoot);
  return async (commandId) => {
    const admin = await loginAdmin(stage, APPROVER);
    try {
      const token = await reauthAdmin(stage, admin, 'OPS_COMMAND');
      const done = await admin.client.call('데모 승인', `POST /v1/ops/commands/${commandId}/approvals`, { body: {}, headers: { 'x-reauth-token': token }, expected: [200, 403, 404, 409, 422] });
      return { status: done.status, title: done.status === 200 ? undefined : done.body?.title };
    } finally {
      await signOutAdmin(admin).catch(() => undefined);
    }
  };
}

async function main() {
  const { values } = parseArgs({ options: { 'server-root': { type: 'string' }, port: { type: 'string', default: '4020' } } });
  if (!values['server-root']) throw new Error('쓰는 법: node tools/local/demo-approver.mjs --server-root <로컬 서버를 켠 폴더> [--port 4020]');
  const { URLS } = await import('./flows/lib/stage.mjs');
  const server = createDemoApprover({ consoleOrigin: URLS.console, approve: await approverFor(values['server-root']) });
  server.listen(Number(values.port), '127.0.0.1', () => console.log(`데모 승인자 도우미가 켜졌습니다: http://127.0.0.1:${values.port}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  });
}
