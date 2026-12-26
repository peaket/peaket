// api-client 생성물 시험(docs/frontend.md §2.2 '생성물'·§4.1, BUILD_ORDER BAS-041). 실행: pnpm --filter @peaket/api-client test
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, test } from 'vitest';
import { OPERATIONS } from '../src/gen/operations';
import { FAN_OPERATIONS } from '../src/gen/operations-fan';
import { OPS_OPERATIONS } from '../src/gen/operations-ops';
import { PARTNER_OPERATIONS } from '../src/gen/operations-partner';
import { PROBLEM_TYPES } from '../src/gen/problem-types';
import { T0_TEXT_PLAIN_OPERATIONS } from '../src/client';
import type { ApprovalRequest } from '../src/gen/model/approvalRequest';
// F-06-3 S3: 생성 타입이 생기기 전에는 이 type import가 tsc에서 실패한다(계획 §6 '생성 타입').
import type { getOpsSettlementApprovalBriefResponse200 } from '../src/gen/endpoints/ops/ops';
import type { SettlementApprovalBrief } from '../src/gen/model';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const spec = parse(readFileSync(join(ROOT, 'docs/api/openapi.yaml'), 'utf8')) as {
  paths: Record<string, Record<string, { operationId: string; parameters?: { $ref?: string }[] }>>;
  'x-peaket-problem-types': { types: Record<string, { status: number; title: string }> };
};
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const ops = Object.values(OPERATIONS);

describe('작업 서술 표(src/gen/operations.ts)', () => {
  test('계약의 모든 작업이 작업 이름·메서드·경로로 한 번씩 있다', () => {
    const fromSpec = Object.entries(spec.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]).map((m) => `${item[m]!.operationId} ${m.toUpperCase()} ${path}`));
    expect(ops.map((o) => `${o.operationId} ${o.method} ${o.path}`).sort()).toEqual(fromSpec.sort());
    expect(fromSpec.length).toBeGreaterThan(270);
  });

  test('호스트는 x-peaket-gateways 규칙과 경로 servers로 정한다(§4.1 호스트)', () => {
    expect(OPERATIONS.createEventHold.host).toBe('api');
    expect(OPERATIONS.createQueueEntry.host).toBe('queue');
    expect(OPERATIONS.getQueueSegmentState.host).toBe('queue-files');
    expect(OPERATIONS.listOpsAdminAccounts.host).toBe('ops-api');
    expect(OPERATIONS.createPartnerAuthSession.host).toBe('partner-api');
    expect(OPERATIONS.createScannerScan.host).toBe('scanner-api');
    // 계정 연결 제안은 identity 태그지만 소비자 웹 앱 서버(www)가 받는다(태그로 호스트를 고르지 않는다)
    expect(OPERATIONS.getIdentityLinkProposal.host).toBe('www');
  });

  test('작업 종류(시간 초과)는 롱 폴링·대기 상태 파일·올리기·읽기·쓰기로 나뉜다(§4.1 시간 초과)', () => {
    expect(OPERATIONS.getOrderPaymentStatus.kind).toBe('longpoll');
    expect(OPERATIONS.getQueueSegmentState.kind).toBe('queue-file');
    expect(OPERATIONS.getQueueSegmentState).toMatchObject({ cache: 'no-store' });
    expect(OPERATIONS.createReviewImage.kind).toBe('upload');
    expect(OPERATIONS.getHome.kind).toBe('read');
    expect(OPERATIONS.createOrder.kind).toBe('write');
  });

  test('T=0 text/plain 두 호출은 계약(requestBody text/plain)에서 읽고, 손으로 적은 목록과 같다(FE-T3)', () => {
    expect(ops.filter((o) => 't0' in o && o.t0).map((o) => `${o.method} ${o.path}`).sort()).toEqual([...T0_TEXT_PLAIN_OPERATIONS].sort());
  });

  test('멱등 키·If-Match·쿠키는 계약의 매개변수와 security에서 읽는다', () => {
    const withParam = (name: string) =>
      Object.entries(spec.paths).flatMap(([, item]) => METHODS.filter((m) => item[m]?.parameters?.some((p) => p.$ref?.endsWith(`/${name}`))).map((m) => item[m]!.operationId)).sort();
    expect(ops.filter((o) => 'idempotent' in o && o.idempotent).map((o) => o.operationId).sort()).toEqual(withParam('IdempotencyKey'));
    expect(ops.filter((o) => 'ifMatch' in o && o.ifMatch).map((o) => o.operationId).sort()).toEqual(withParam('IfMatch'));
    // 구매 세션 서명 작업: 매개변수에 PurchaseSeq가 있는 작업(ADR-0221 결정 5)
    expect(ops.filter((o) => 'purchaseSigned' in o && o.purchaseSigned).map((o) => o.operationId).sort()).toEqual(withParam('PurchaseSeq'));
    expect(withParam('PurchaseSeq').length).toBeGreaterThan(0);
    expect(OPERATIONS.getHome.cookie).toBe(false); // security: []
    expect(OPERATIONS.listTickets.cookie).toBe(true); // 전역 fanCookie
    expect(OPERATIONS.createScannerScan.cookie).toBe(false); // DPoP 머리
    expect(OPERATIONS.getIdentityLinkProposal.cookie).toBe(true); // linkCookie
  });
});

test('생성기는 확장 칸 값이 틀리거나 같은 주소에 맞는 작업 틀이 둘이면 실패한다(새 맥락 리뷰, BAS-041)', async () => {
  const { operationsOf } = await import('../scripts/generate.mjs');
  const base = { 'x-peaket-gateways': { rules: [{ prefix: '/v1/', server: 'https://api.peaket.example' }] }, security: [] };
  expect(() => operationsOf({ ...base, paths: { '/v1/a': { get: { operationId: 'getA', 'x-peaket-timeout': 'longpol', responses: {} } } } })).toThrow(/x-peaket-timeout/);
  expect(() => operationsOf({ ...base, paths: { '/v1/a': { get: { operationId: 'getA', 'x-peaket-fetch-cache': 'nostore', responses: {} } } } })).toThrow(/x-peaket-fetch-cache/);
  expect(() => operationsOf({ ...base, paths: { '/v1/a/{x}': { get: { operationId: 'getAX', responses: {} } }, '/v1/a/{y}': { get: { operationId: 'getAY', responses: {} } } } })).toThrow(/겹/);
});

test('오류 목록 표(src/gen/problem-types.ts)는 계약의 x-peaket-problem-types와 같다', () => {
  expect(PROBLEM_TYPES).toEqual(spec['x-peaket-problem-types'].types);
});

function files(dir: string, base = dir, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) files(p, base, out);
    else out.push(p.slice(base.length + 1).replace(/\\/g, '/'));
  }
  return out.sort();
}

describe('F-06-3 S3 정산 승인 브리프 생성물', () => {
  test('F-06-3 S3 ① getOpsSettlementApprovalBrief는 GET 단건·ops-api·cookie·read다', () => {
    expect(OPERATIONS.getOpsSettlementApprovalBrief).toMatchObject({
      operationId: 'getOpsSettlementApprovalBrief',
      method: 'GET',
      path: '/v1/ops/settlements/{statementId}/approval-brief',
      host: 'ops-api',
      kind: 'read',
      cookie: true,
      cache: 'no-store',
    });
    expect('idempotent' in OPERATIONS.getOpsSettlementApprovalBrief).toBe(false);
  });

  test('F-06-3 S3 ② 생성 함수의 응답 타입이 여덟 칸을 준다(타입 대입)', () => {
    // 이 시험은 tsc에서도 돈다: 응답 타입이 SettlementApprovalBrief와 맞지 않으면 대입이 실패한다.
    // 응답 타입은 docs/api/guidelines.md §1대로 열려 있을 수 있다(IR-01). 닫힘(index signature 없음)을 요구하지 않고 여덟 칸만 본다.
    expect('getOpsSettlementApprovalBrief' in OPERATIONS).toBe(true);
    const brief: getOpsSettlementApprovalBriefResponse200['data'] = {
      statementId: '0194c000-0000-7000-8000-00000000f001',
      status: 'NOTIFIED',
      grossAmount: 30_000_000,
      refundAmount: 2_000_000,
      commissionAmount: 2_800_000,
      commissionVat: 280_000,
      offsetAmount: 0,
      payoutAmount: 24_920_000,
    };
    const asModel: SettlementApprovalBrief = brief;
    expect(Object.keys(asModel).sort()).toEqual(['statementId', 'status', 'grossAmount', 'refundAmount', 'commissionAmount', 'commissionVat', 'offsetAmount', 'payoutAmount'].sort());
  });

  test('F-06-3 S3 ③ 기존 createOpsSettlementAdjustment·ApprovalRequest 생성물은 그대로다', () => {
    expect(OPERATIONS.createOpsSettlementAdjustment).toMatchObject({
      operationId: 'createOpsSettlementAdjustment',
      method: 'POST',
      path: '/v1/ops/settlements/{statementId}/adjustments',
      host: 'ops-api',
      kind: 'write',
      idempotent: true,
      cookie: true,
    });
  });
});

test('커밋한 생성물이 지금 계약에서 다시 만든 것과 같다(CI 생성 코드 차이)', { timeout: 300_000 }, async () => {
  const { generateAll } = await import('../scripts/generate.mjs');
  const work = mkdtempSync(join(tmpdir(), 'api-client-gen-test-'));
  try {
    mkdirSync(join(work, 'src'), { recursive: true });
    cpSync(fileURLToPath(new URL('../src/orval-fetch.ts', import.meta.url)), join(work, 'src', 'orval-fetch.ts'));
    await generateAll(work);
    const fresh = join(work, 'src', 'gen');
    const committed = fileURLToPath(new URL('../src/gen', import.meta.url));
    expect(files(fresh)).toEqual(files(committed));
    const differ = files(fresh).filter((f) => readFileSync(join(fresh, f), 'utf8') !== readFileSync(join(committed, f), 'utf8'));
    expect(differ).toEqual([]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('F-06-3 S2a 생성 타입 ApprovalRequest는 payeeDigest를 문자열·null·없음으로 받는다', () => {
  // 기준 트리에서는 생성 인터페이스에 칸이 없어 typecheck가 깨진다(값은 plan '## 실패 확인').
  // 구현이 계약과 생성물을 맞추면 이 대입이 그대로 통과한다. 런타임에는 타입이 지워지므로 이 시험은 초록불이다.
  const values: ApprovalRequest['payeeDigest'][] = ['a'.repeat(64), null, undefined];
  expect(values).toEqual(['a'.repeat(64), null, undefined]);
});

// 앱은 자기 표만 꽂는다(setOrvalClient). 그 앱이 쓰는 생성 함수가 표에 없으면 실행 중에야 '계약에 없는 작업'으로 끝나므로 여기서 먼저 막는다
describe('BAS-041 앱별 작업 표', () => {
  test.each([
    ['소비자 웹', FAN_OPERATIONS, ['api', 'queue', 'queue-files', 'www', 'staff'], ['createOpsReviewModeration'], ['catalog', 'identity', 'orders', 'queue', 'reviews', 'seats', 'shop', 'support', 'tickets']],
    ['관제', OPS_OPERATIONS, ['ops-api'], [], ['ops', 'investigations']],
    ['파트너', PARTNER_OPERATIONS, ['partner-api'], [], ['partner', 'webhooks']],
  ] as [string, Record<string, unknown>, string[], string[], string[]][])('%s 표는 전체 표에서 그 앱 호스트의 작업을 빠짐없이 담고, 그 앱이 쓰는 생성 함수도 모두 담는다', (_app, table, hosts, also, tags) => {
    expect(table).toEqual(Object.fromEntries(Object.entries(OPERATIONS).filter(([id, o]) => hosts.includes(o.host) || also.includes(id))));
    for (const tag of tags) {
      const src = readFileSync(new URL(`../src/gen/endpoints/${tag}/${tag}.ts`, import.meta.url), 'utf8');
      const called = [...src.matchAll(/^export const (\w+) = async/gm)].map((m) => m[1]!);
      expect(called.length).toBeGreaterThan(0);
      expect(called.filter((id) => !(id in table))).toEqual([]);
    }
  });

  test('앱의 원본은 전체 표(OPERATIONS)를 가져오지 않는다', () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
    const bad = ['web', 'partner', 'console-host'].flatMap((app) => files(join(ROOT, 'apps', app, 'src'))).filter((f) => {
      const src = readFileSync(f, 'utf8');
      // 정적 가져오기와 늦은 가져오기 둘 다 본다. 형만 가져오는 import type은 묶음에 들지 않는다
      return [...src.matchAll(/import \{([^}]*)\} from '@peaket\/api-client'/g), ...src.matchAll(/\{([^{}]*)\}[^=;]*=\s*await (?:Promise\.all\(\[\s*)?import\('@peaket\/api-client'\)/g)].some((m) => /(?<![A-Z_]|: |as )OPERATIONS\b/.test(m[1]!));
    });
    expect(bad).toEqual([]);
  });
});
