// 대기열·입장·구매 세션이 쓰는 키가 키 목록 문서에 빠짐없이 있는지(docs/security/asvs/queue-admission.md 11.1.1·11.1.2, 정본 docs/security/secrets-and-keys.md).
// 코드에 새 키 환경 변수가 생기면 아래 표에 없는 이름으로 실패하니, 문서에 먼저 적고 표에 잇는다.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DOC = readFileSync(join(ROOT, 'docs/security/secrets-and-keys.md'), 'utf8');
const rows = DOC.split('\n').filter((l) => l.startsWith('| '));
const SERVICES = ['queue-svc', 'admission-ctrl', 'purchase-svc', 'realtime-gw'];
const filesOf = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? filesOf(join(dir, n)) : n.endsWith('.ts') ? [join(dir, n)] : []));

/** 서비스마다 원본에 나온 키 환경 변수 이름(한 번만 읽는다) */
const envOf = new Map(
  readdirSync(join(ROOT, 'services')).flatMap((s): [string, Set<string>][] => {
    try {
      return [[s, new Set(filesOf(join(ROOT, 'services', s, 'src')).flatMap((f) => readFileSync(f, 'utf8').match(/PEAKET_[A-Z0-9_]*(?:KEYS?|JWKS?|SECRET)(?:_[A-Z0-9_]+)?/g) ?? []))]];
    } catch {
      return [];
    }
  }),
);

/** 키 환경 변수의 앞머리 → 키 목록 표의 첫 칸. 앞머리가 긴 것이 먼저다 */
const KEYS: [RegExp, string][] = [
  [/^PEAKET_QUEUE_TOKEN_KEY/, '대기표 서명 키'],
  [/^PEAKET_ARRIVAL_COOKIE_KEY/, '도착 시각 쿠키 서명 키'],
  [/^PEAKET_FIRST_VISIT_COOKIE_KEYS/, '최초 방문 쿠키 서명 키'],
  [/^PEAKET_ADMISSION_TOKEN_KEY/, '대기열 입장 토큰 서명 키'],
  [/^PEAKET_PURCHASE_ECDH_(KEY|PUBLIC_JWK)/, '구매 세션 서버 ECDH 키'],
  [/^PEAKET_SHUFFLE_SEED_KMS_KEY/, '셔플 시드'],
  [/^PEAKET_RUNBOOK_(SIGNING_KEY|COMMANDER_KEYS)/, '비상 런북 운영자 서명 키'],
];
/** 공개키 묶음과 그 주소, 오류 표시 글은 비밀 키가 아니다 */
const NOT_A_KEY = /^PEAKET_(ADMISSION|IDENTITY_\w+)_JWKS(_URL)?$|^PEAKET_CORRUPT_KEY$/;

describe('키 목록 문서', () => {
  test('[ASVS v5.0.0-11.1.2] 네 서비스가 읽는 키 환경 변수는 모두 키 목록의 한 행에 이어지고, 그 키의 쓸 수 있는 곳·없는 곳이 적혀 있다', () => {
    const used = [...new Set(SERVICES.flatMap((s) => [...envOf.get(s)!]))].filter((n) => !NOT_A_KEY.test(n));
    expect(used.length).toBeGreaterThanOrEqual(10);
    expect(used.filter((n) => !KEYS.some(([re]) => re.test(n)))).toEqual([]);
    for (const [, label] of KEYS) expect(rows.some((r) => r.startsWith(`| ${label} |`)), label).toBe(true);
    // '키 사용 범위' 표: 앞은 쓸 수 있는 곳, 뒤는 쓰면 안 되는 곳
    for (const scope of ['대기열 HMAC 키(대기표, 도착 시각 쿠키, 최초 방문 쿠키)', '토큰 서명 키(팬 액세스, 관리, 현장 스태프, 입장 토큰)', '구매 세션 서버 ECDH 키와 요청 인증 키']) {
      const row = rows.find((r) => r.startsWith(`| ${scope} |`));
      const cells = row?.split(' | ').map((c) => c.replace(/^\| | \|$/g, '').trim()) ?? [];
      expect(cells.length, scope).toBeGreaterThanOrEqual(3);
      expect(cells.slice(1, 3).every((c) => c.length > 5), scope).toBe(true);
    }
  });

  test('[ASVS v5.0.0-11.1.1] 대기표·쿠키·입장 토큰·구매 세션 키의 교체 기간은 90일이고, 대기표 키는 queue-svc 하나, 도착 시각 쿠키 키는 엣지 함수와 queue-svc 둘만 쓴다', () => {
    const row = (label: string) => rows.find((r) => r.startsWith(`| ${label} |`)) ?? '';
    for (const label of ['대기표 서명 키', '도착 시각 쿠키 서명 키', '최초 방문 쿠키 서명 키', '대기열 입장 토큰 서명 키', '구매 세션 서버 ECDH 키']) expect(row(label), label).toMatch(/90일/);
    // 코드에서 그 키의 환경 변수를 읽는 서비스도 문서와 같다
    const readers = (prefix: RegExp) => [...envOf].filter(([, names]) => [...names].some((n) => prefix.test(n))).map(([s]) => s);
    expect(readers(/PEAKET_QUEUE_TOKEN_KEY/)).toEqual(['queue-svc']);
    expect(readers(/PEAKET_ARRIVAL_COOKIE_KEY/)).toEqual(['queue-svc']);
    expect(readers(/PEAKET_ADMISSION_TOKEN_KEY/)).toEqual(['queue-svc']);
    expect(readers(/PEAKET_PURCHASE_ECDH_KEY/)).toEqual(['purchase-svc']);
  });
});
