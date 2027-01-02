#!/usr/bin/env node
// 로컬 개발 서버(dev-stack)의 관리 화면을, 그 계정의 시험용 패스키가 든 브라우저 창으로 연다(LCH-150). 로컬 전용이다.
// 배송 명단·예매자 명단 내려받기처럼 패스키까지 묻는 일은 보통 창에서는 끝낼 수 없다. 시드가 넣은 패스키의 열쇠가 어느 브라우저에도 없기 때문이다.
// 화면과 서버는 그대로 둔다. 창만 크롬의 개발자 기능(WebAuthn 가상 인증기)으로 그 열쇠를 갖고, 지문 대신 저절로 답한다.
// 쓰는 법(로컬 서버 폴더에서): node tools/local/dev-browser.mjs [계정]   계정을 적지 않으면 stella-admin. dev-accounts.mjs가 더한 계정(hana, bora, yuna, jun, minho, stella-second)도 된다
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_SECRETS_FILE, demoAccountSecrets, demoAuth, totpAt } from './demo-auth.mjs';
import { PASSKEY_ACCOUNTS, localAccountSecrets } from './dev-accounts.mjs';

const PARTNER = 'http://localhost:3001';
const CONSOLE = 'http://localhost:3002';
const STEP_SECONDS = 30;

/** 계정이 로그인하는 화면. 파트너 계정만 파트너 콘솔이고 나머지는 관제 콘솔이다 */
export const originOf = (accountKey) => (accountKey.startsWith('stella-') || accountKey.startsWith('partner-') ? PARTNER : CONSOLE);

/** 설치된 크롬이나 엣지 */
export function browserPath(env = process.env, exists = existsSync) {
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
  const candidates = [
    ...(env.PEAKET_BROWSER ? [env.PEAKET_BROWSER] : []),
    ...roots.map((r) => join(r, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    ...roots.map((r) => join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ];
  return candidates.find((p) => exists(p));
}

/**
 * CDP WebAuthn.addCredential에 넣을 값. 서버는 서명 횟수가 지난번보다 커야 받으므로, 창을 새로 열 때마다 커지는 지금 시각(초)에서 센다.
 */
export function virtualCredential(passkey, nowMs) {
  return {
    credentialId: Buffer.from(passkey.credentialId, 'base64url').toString('base64'),
    isResidentCredential: true,
    rpId: 'localhost',
    privateKey: passkey.privateKey,
    userHandle: Buffer.from(passkey.userHandle, 'base64url').toString('base64'),
    signCount: Math.floor(nowMs / 1000),
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 탭 하나에 붙은 CDP. 답이 오류면 던진다 */
async function attach(url) {
  const socket = new WebSocket(url);
  await new Promise((ok, no) => {
    socket.addEventListener('open', ok, { once: true });
    socket.addEventListener('error', () => no(new Error('브라우저에 붙지 못했습니다')), { once: true });
  });
  let last = 0;
  const waiting = new Map();
  socket.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    const job = waiting.get(m.id);
    if (!job) return;
    waiting.delete(m.id);
    if (m.error) job.no(new Error(m.error.message));
    else job.ok(m.result);
  });
  return (method, params = {}) =>
    new Promise((ok, no) => {
      const id = ++last;
      waiting.set(id, { ok, no });
      socket.send(JSON.stringify({ id, method, params }));
    });
}

/** 크롬이 고른 디버그 포트와 첫 탭 */
async function firstTab(profile) {
  for (let i = 0; i < 100; i += 1) {
    await wait(200);
    try {
      const [port] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n');
      const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const tab = tabs.find((t) => t.type === 'page');
      if (tab) return tab.webSocketDebuggerUrl;
    } catch {
      // 아직 켜지는 중이다
    }
  }
  throw new Error('브라우저가 20초 안에 켜지지 않았습니다');
}

/** 패스키가 든 새 창으로 그 콘솔의 로그인 화면을 연다 */
export async function openWithPasskey(origin, passkey, { args = [] } = {}) {
  const path = browserPath();
  if (!path) throw new Error('크롬이나 엣지를 찾지 못했습니다. PEAKET_BROWSER에 실행 파일 경로를 적어 주세요');
  const profile = mkdtempSync(join(tmpdir(), 'peaket-dev-browser-'));
  const browser = spawn(path, [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', ...args, 'about:blank'], { stdio: 'ignore' });
  const closed = new Promise((r) => browser.once('exit', r));
  // 창을 닫으면 로그인 쿠키가 든 임시 프로필을 지운다
  void closed.then(() => rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const send = await attach(await firstTab(profile));
  await send('WebAuthn.enable');
  const { authenticatorId } = await send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await send('WebAuthn.addCredential', { authenticatorId, credential: virtualCredential(passkey, Date.now()) });
  await send('Page.navigate', { url: `${origin}/login` });
  return { browser, closed, send };
}

/** 시드 계정은 데모 시드에서, dev-accounts.mjs가 더한 계정은 그 도구에서 값을 찾는다 */
async function secretsOf(accountKey) {
  if (Object.hasOwn(PASSKEY_ACCOUNTS, accountKey)) return localAccountSecrets(DEMO_SECRETS_FILE, accountKey);
  const { passkey } = await demoAuth('passkey', accountKey);
  return { ...demoAccountSecrets(accountKey), passkey };
}

async function main() {
  const accountKey = process.argv[2] ?? 'stella-admin';
  const { password, totpSeed, passkey } = await secretsOf(accountKey);
  const origin = originOf(accountKey);
  const { closed } = await openWithPasskey(origin, passkey);
  console.log(`창을 열었습니다: ${origin}/login`);
  console.log(`이메일   ${accountKey === 'second-commander' ? 'second' : accountKey}@peaket.test`);
  console.log(`비밀번호 ${password}`);
  console.log('비밀번호나 인증 앱을 화면에서 바꿨으면 바꾼 것을 씁니다. 위 값과 아래 코드는 처음 만든 계정의 것입니다.');
  console.log('패스키는 처음 열린 탭에서만 저절로 답합니다. 한 번 쓴 코드는 다시 받지 않으니, 로그인한 뒤 또 물으면 다음 코드를 기다려 주세요. 창을 닫으면 끝납니다.');
  let isOpen = true;
  void closed.then(() => {
    isOpen = false;
  });
  while (isOpen) {
    const left = STEP_SECONDS - (Math.floor(Date.now() / 1000) % STEP_SECONDS);
    process.stdout.write(`\r인증 앱 코드 ${totpAt(totpSeed)} (남은 ${String(left).padStart(2)}초) `);
    await Promise.race([closed, wait(1000)]);
  }
  process.stdout.write('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
