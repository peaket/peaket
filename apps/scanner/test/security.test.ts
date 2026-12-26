// 스캐너 앱 원본의 보안 규칙(docs/security/asvs/offline-gate.md의 apps/scanner 행). 실행 결과가 아니라 '하지 않는 일'을 원본 전체에서 본다.
// 목록 밖의 것이 새로 들어오면 여기서 실패한다. 정말 필요하면 추적 표의 근거와 이 목록을 함께 고친다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { packageStateOf } from '../src/entities/event-package/model/package-state.ts';
import { EVENT, vectorOf } from './scanner-fixture.ts';

const APP = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(join(APP, rel), 'utf8');

/** 주석을 뺀 앱 원본(시험과 개발용 미리보기 화면은 배포 묶음에 들지 않아 뺀다) */
const sources = readdirSync(join(APP, 'src'), { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !/[\\/]preview([\\/]|$)/.test(e.parentPath))
  .map((e) => {
    const path = join(e.parentPath, e.name);
    return { path: path.slice(APP.length).replaceAll('\\', '/'), text: readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1') };
  });
const html = read('index.html');
const found = (re: RegExp) => sources.flatMap((s) => [...s.text.matchAll(re)].map((m) => `${s.path}: ${m[0]}`));

test('앱 원본을 실제로 읽었다', () => {
  assert.ok(sources.length > 40, `원본 ${sources.length}개`);
  assert.ok(sources.some((s) => s.path.endsWith('shared/lib/qr-v1.ts')));
});

test('[ASVS v5.0.0-3.2.1] 받은 글과 찍은 QR을 HTML로 넣는 코드가 없다', () => {
  assert.deepEqual(found(/dangerouslySetInnerHTML|\b(?:innerHTML|outerHTML|insertAdjacentHTML|srcdoc|createContextualFragment)\b|document\.write\b|\bDOMParser\b/g), []);
});

test('[ASVS v5.0.0-3.7.2] 다른 주소로 자동 이동하는 코드가 없고, 화면 이동은 같은 출처의 경로뿐이다', () => {
  assert.deepEqual(found(/window\.open|location\.(?:assign|replace)\s*\(|location(?:\.href)?\s*=(?!=)|http-equiv/g), []);
  // navigate()에 넘기는 값은 앱이 정한 경로다. 다른 출처 주소(//host 포함)가 없다
  const targets = found(/navigate\(\s*(["'`])(.*?)\1/g);
  assert.ok(targets.length > 0, 'navigate 호출을 찾지 못했다');
  for (const t of targets) assert.match(t, /navigate\(\s*["'`]\/(?!\/)/, t);
});

test('[ASVS v5.0.0-3.6.1] [ASVS v5.0.0-14.2.3] 첫 HTML과 원본이 바깥 스크립트·글꼴·분석 도구를 싣지 않고, 적힌 주소는 스캐너 API뿐이다', () => {
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
  assert.ok(refs.length > 0);
  for (const ref of refs) assert.match(ref, /^\/(?!\/)/, `index.html이 다른 출처를 싣는다: ${ref}`);
  assert.deepEqual(new Set(sources.flatMap((s) => [...s.text.matchAll(/["'`](https?:\/\/[^"'`/]+)/g)].map((m) => m[1]))), new Set(['http://localhost:3001', 'https://scanner-api.peaket.example']));
  assert.deepEqual(found(/importScripts\(|createElement\(\s*["']script["']/g), []);
});

test('[ASVS v5.0.0-3.7.1] 플러그인과 낡은 브라우저 기술을 쓰지 않는다', () => {
  assert.deepEqual(found(/(?<!\w)<(?:object|embed|applet|frame)\b|\bActiveXObject\b|navigator\.plugins|application\/x-shockwave/gi), []);
  assert.doesNotMatch(html, /<(?:object|embed|applet|frame)\b/i);
});

test('[ASVS v5.0.0-11.2.1] [ASVS v5.0.0-11.2.3] [ASVS v5.0.0-11.4.1] [ASVS v5.0.0-11.4.3] [ASVS v5.0.0-11.6.1] 암호는 브라우저 WebCrypto의 ECDSA P-256과 SHA-256만 쓴다', () => {
  const algorithms = found(/["'](?:MD5|SHA-?\d+|ECDSA|ECDH|Ed25519|HMAC|AES-\w+|RSA[\w-]*|P-\d+|HKDF|PBKDF2)["']/g).map((x) => x.replace(/^.*["'](.*)["']$/, '$1'));
  assert.deepEqual([...new Set(algorithms)].sort(), ['ECDSA', 'P-256', 'SHA-256']);
  assert.deepEqual(found(/Math\.random/g), []);
  // 암호 라이브러리를 따로 들이지 않는다
  const { dependencies } = JSON.parse(read('package.json')) as { dependencies: Record<string, string> };
  assert.deepEqual(Object.keys(dependencies).filter((name) => /crypto|noble|elliptic|jose|jws|jwt|sjcl|forge|tweetnacl/i.test(name)), []);
});

test('[ASVS v5.0.0-15.3.6] 티켓 목록은 Map이라 __proto__ 같은 티켓 ID가 와도 원형이 바뀌지 않는다', () => {
  const ticket = { ticketId: '__proto__', gateZone: '동문', seatLabel: 'A-1', status: 'ACTIVE', statusVersion: 1, keys: [] };
  const state = packageStateOf(
    { eventId: EVENT, reentryAllowed: false, gateZones: ['동문'], serverTime: '2026-12-24T00:00:00.000Z', tickets: [ticket], revokedKeyIds: [], lastSeq: 1, versionVector: vectorOf() } as unknown as Parameters<typeof packageStateOf>[0],
    { gateZone: '동문', mode: 'IN', version: 1 },
  );
  assert.ok(state.tickets instanceof Map);
  assert.equal(state.tickets.get('__proto__')?.seatLabel, 'A-1');
  assert.equal(({} as { seatLabel?: string }).seatLabel, undefined);
});
