#!/usr/bin/env node
// 로컬 개발의 사람 확인 흉내 검증 서버(ADR-0519, 계획 FEAT-partner-account-security-2026-12-23 AS-19, docs/security/auth-controls.md §2.3).
// 개발 서버의 흉내 창이 준 토큰(sim.<action>.<UUID>, apps/partner/src/features/human-check/dev-simulator.ts, apps/web/src/features/human-check/load.ts)에 Cloudflare siteverify의 꼴로 답한다.
// 진짜처럼 토큰은 한 번만 받고, 답이 늦어 같은 멱등 키로 다시 물으면 같은 답을 준다. local·ci에서만 켜지고 루프백에만 뜬다.
// 쓰는 법: PEAKET_ENV=local node tools/local/mock-siteverify.mjs <포트>
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const PATH = '/turnstile/v0/siteverify';
/** 검증하는 서비스가 요구하는 hostname(PEAKET_TURNSTILE_HOSTNAME_*의 기본값). login은 파트너·관제 로그인(identity-svc)이고, 그 밖의 action은 팬 웹(trust-svc)이다 */
const WEB_HOSTNAME = 'www.peaket.example';
const PARTNER_HOSTNAME = 'partner.peaket.example';
const CONSOLE_HOSTNAME = 'console.peaket.example';
const TOKEN = /^sim\.([a-z_-]{1,32})\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(\.console)?$/;
const MAX_BODY_BYTES = 16 * 1024;

/** 토큰을 만든 화면의 hostname. 관제 흉내 창의 토큰은 끝에 .console이 붙는다 */
function hostnameOf(action, isConsole) {
  if (isConsole) return CONSOLE_HOSTNAME;
  return action === 'login' ? PARTNER_HOSTNAME : WEB_HOSTNAME;
}

const refuse = (code) => ({ success: false, 'error-codes': [code] });

/** 물음 하나의 답. usedBy는 이미 받은 토큰마다 그때의 멱등 키다 */
function verdictOf(form, usedBy) {
  if (!form.get('secret')) return refuse('missing-input-secret');
  const token = form.get('response');
  if (!token) return refuse('missing-input-response');
  const [, action, isConsole] = TOKEN.exec(token) ?? [];
  if (!action) return refuse('invalid-input-response');
  const key = form.get('idempotency_key');
  if (usedBy.has(token) && (key === null || usedBy.get(token) !== key)) return refuse('timeout-or-duplicate');
  usedBy.set(token, key);
  return { success: true, 'error-codes': [], challenge_ts: new Date().toISOString(), hostname: hostnameOf(action, Boolean(isConsole)), action };
}

async function readForm(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY_BYTES) return null;
  }
  return new URLSearchParams(body);
}

/** 서버를 띄운다. port가 0이면 빈 포트를 고른다 */
export async function startSiteverify({ port, env }) {
  if (!['local', 'ci'].includes(env.PEAKET_ENV)) throw new Error('흉내 검증 서버는 PEAKET_ENV가 local이나 ci일 때만 뜬다');
  const usedBy = new Map();
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== PATH) {
      res.writeHead(404).end();
      return;
    }
    const form = await readForm(req).catch(() => null);
    if (form === null) {
      res.writeHead(400, { connection: 'close' }).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(verdictOf(form, usedBy)));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}${PATH}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2]);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    console.error('쓰는 법: PEAKET_ENV=local node tools/local/mock-siteverify.mjs <포트>');
    process.exit(2);
  }
  try {
    const { url } = await startSiteverify({ port, env: process.env });
    console.log(`사람 확인 흉내 검증 서버: ${url}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
