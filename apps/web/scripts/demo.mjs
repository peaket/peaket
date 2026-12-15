#!/usr/bin/env node
// 소비자 웹을 눈으로 보고 눌러 보는 한 명령(로컬 전용): pnpm --filter @peaket/web demo
// 띄우는 것: 시연 목록 가짜 API(4010) · 모의 본인확인기관(4020) · 모의 로그인 제공자(18900) · 로그인 세션 대역 · 대기실(3004) · 소비자 웹(3000). Docker는 쓰지 않는다.
// 실제 카카오·네이버·구글 로그인: apps/web/.env.social.local(커밋하지 않는다, social.env.example을 복사)에 키를 적으면 적은 제공자만 실제 주소로 간다.
//   제공자 콘솔에 등록할 돌아올 주소는 http://localhost:3000/login/callback/{kakao|naver|google}이다.
// 나라별 첫 언어를 보려면 PEAKET_DEV_VIEWER_COUNTRY=JP처럼 준다(CDN이 다는 나라 머리를 흉내 낸다).
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startIdentityStub, TOKEN_ISSUER } from '../src/features/social-login/server/testing.mjs';
import { startMockIdv } from '../../../services/identity-svc/scripts/mock-idv.mjs';
import { startMockApi } from './mock-api.mjs';
import { CLIENT, PROVIDERS, startMockOP } from './mock-oidc.mjs';

const WEB_DIR = resolve(fileURLToPath(import.meta.url), '..', '..');
const WEB = 'http://localhost:3000';
const API = 'http://localhost:4010';
const IDV = 'http://127.0.0.1:4020';

/** 'NAME=값' 줄만 읽는다. 빈 줄과 #은 건너뛴다 */
export function parseEnv(text) {
  const out = {};
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && m[2]) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** 제공자마다: 실제 키가 있으면 그 키(운영 issuer), 없으면 모의 제공자 */
export function providerEnv(real, issuerOf) {
  const env = {};
  const mode = {};
  for (const p of PROVIDERS) {
    const id = `PEAKET_OIDC_${p.toUpperCase()}_CLIENT_ID`;
    const secret = `PEAKET_OIDC_${p.toUpperCase()}_CLIENT_SECRET`;
    const live = Boolean(real[id] && real[secret]);
    mode[p] = live ? '실제' : '모의';
    env[id] = live ? real[id] : CLIENT[p].id;
    env[secret] = live ? real[secret] : CLIENT[p].secret;
    if (!live) env[`PEAKET_OIDC_${p.toUpperCase()}_ISSUER`] = issuerOf(p);
  }
  return { env, mode };
}

const children = new Set();
/** 서버 하나를 띄운다. 개발 서버가 한꺼번에 많은 화면을 그리다 갑자기 죽으면(드물다) 세 번까지 다시 띄운다 */
function run(args, cwd, env, retries = 3) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' });
  children.add(child);
  child.on('exit', (code) => {
    children.delete(child);
    if (!code) return;
    if (retries === 0) process.exit(code);
    console.log(`\n서버가 멈춰 다시 띄웁니다(종료 코드 ${code})\n`);
    run(args, cwd, env, retries - 1);
  });
}
const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};

async function main() {
  // 로그인 경로는 계약 패키지의 빌드 결과를 읽는다(next.config.ts CONTRACTS_DIST)
  const contracts = resolve(WEB_DIR, '../../packages/contracts');
  if (!existsSync(join(contracts, 'dist', 'proto', 'index.js'))) execFileSync(process.execPath, [join(contracts, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.build.json'], { cwd: contracts, stdio: 'inherit' });
  const socialFile = join(WEB_DIR, '.env.social.local');
  const real = existsSync(socialFile) ? parseEnv(readFileSync(socialFile, 'utf8')) : {};
  const oidc = await startMockOP(18900);
  const identity = await startIdentityStub();
  const providers = providerEnv(real, (p) => oidc.issuer(p));
  await startMockIdv({ port: 4020, returnUrl: `${WEB}/verify/return`, env: { PEAKET_ENV: 'local' } });
  await startMockApi({ port: 4010, webOrigin: WEB, idvUrl: `${IDV}/verify`, catalog: 'demo', login: 'cookie' });

  run([join(WEB_DIR, 'queue-room', 'node_modules', 'vite', 'bin', 'vite.js'), '--port', '3004'], join(WEB_DIR, 'queue-room'), {
    VITE_PEAKET_QUEUE_ORIGIN: API,
    VITE_PEAKET_QUEUE_FILES_ORIGIN: API,
    VITE_PEAKET_API_ORIGIN: API,
  });
  run([join(WEB_DIR, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '--port', '3000'], WEB_DIR, {
    PEAKET_ENV: 'local',
    PEAKET_WEB_ORIGIN: WEB,
    PEAKET_WEB_AUTH_SECRET: randomBytes(32).toString('base64'),
    PEAKET_IDENTITY_GRPC: identity.address,
    PEAKET_TOKEN_ISSUER: TOKEN_ISSUER,
    PEAKET_FAN_TOKEN_JWKS: JSON.stringify(identity.jwks),
    ...providers.env,
    PEAKET_API_ORIGIN: API,
    // 공연·굿즈 이름과 소개도 고른 언어로 보인다
    PEAKET_DEMO_CONTENT: '1',
    // 결제는 돈이 오가지 않는 모의 결제창으로 끝까지 이어진다
    NEXT_PUBLIC_PEAKET_PG_SIMULATOR: '1',
    PEAKET_PG_SIM_URL: API,
    PEAKET_PG_SIM_SECRET_KEY: 'demo',
    PEAKET_DEV_STATIC_ORIGIN: API,
    NEXT_PUBLIC_API_ORIGIN: API,
    NEXT_PUBLIC_QUEUE_ORIGIN: API,
    NEXT_PUBLIC_QUEUE_FILES_ORIGIN: API,
    ...(real.NEXT_PUBLIC_KAKAO_JS_KEY ? { NEXT_PUBLIC_KAKAO_JS_KEY: real.NEXT_PUBLIC_KAKAO_JS_KEY } : {}),
    PEAKET_CSP_ORIGINS: JSON.stringify({ api: API, img: API, queue: API, queueFiles: API, identity: IDV }),
  });
  console.log(`\n시연 화면: ${WEB}\n로그인: ${PROVIDERS.map((p) => `${p} ${providers.mode[p]}`).join(' · ')}\n끄기: Ctrl+C\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  await main();
}
