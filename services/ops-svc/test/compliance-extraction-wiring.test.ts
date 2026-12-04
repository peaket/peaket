// 수사기관 자료 추출 실행 조립 단위 시험(C-T59 ⑤ 조립, docs/features/control-tower.md §9 '자료 추출·제출 승인' ④,
// 계획 docs/review/plans/F-03-8-ops.md §3.7·§5.1, 감독 결정 O-8(설정 이름·없을 때)·T-3(core는 http 토큰)).
// ⓐ complianceExtractionFromEnv를 실제로 부른다(가짜 없음). 주소는 열리지 않은 루프백 자리이고 조립만 하므로 네트워크에 닿지 않는다.
// ⓑ 시작 파일 src/main.ts의 글 경계(control-sync-wiring.test.ts와 같은 방법). 약점: 정규식은 덩어리 위치까지만 본다(계획 §10 4, -stage 무대가 보완).
import { readFileSync } from 'node:fs';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  AuthorityExtractionFailed,
  complianceExtractionFromEnv,
  S3ComplianceDocumentBlobs,
  type AuthorityExtractionLog,
  type DataRequestRecord,
} from '../src/modules/compliance/index.js';

const NOW = Date.parse('2026-12-05T00:00:00.000Z');
const SECRET = 'CANARY-AL-SECRET-ct59';
const GRPC_TOKEN = 'CANARY-GRPC-TOKEN-ct59';
const HTTP_TOKEN = 'CANARY-HTTP-TOKEN-ct59';

/** 원천·저장소 설정 이름(O-8). 하나라도 없으면 local·ci는 경고·닫힌 기본값, 그 밖은 시작 실패 */
const REQUIRED = [
  'PEAKET_IDENTITY_GRPC_URL',
  'PEAKET_PURCHASE_GRPC_ADDR',
  'PEAKET_PAYMENT_GRPC_ADDR',
  'PEAKET_CORE_GRPC_URL',
  'PEAKET_ACCESS_LOG_CLICKHOUSE_URL',
  'PEAKET_AL_AUTHORITY_READER_PASSWORD',
  'PEAKET_COMPLIANCE_BUCKET',
] as const;

const FULL: Record<string, string> = {
  PEAKET_IDENTITY_GRPC_URL: '127.0.0.1:1',
  PEAKET_PURCHASE_GRPC_ADDR: '127.0.0.1:2',
  PEAKET_PAYMENT_GRPC_ADDR: '127.0.0.1:3',
  PEAKET_CORE_GRPC_URL: '127.0.0.1:4',
  PEAKET_ACCESS_LOG_CLICKHOUSE_URL: 'http://127.0.0.1:5',
  PEAKET_AL_AUTHORITY_READER_PASSWORD: SECRET,
  PEAKET_COMPLIANCE_BUCKET: 'peaket-compliance-ct59',
  PEAKET_COMPLIANCE_KMS_KEY_ID: 'kms-key-ct59',
  PEAKET_COMPLIANCE_S3_ENDPOINT: 'http://127.0.0.1:6',
  PEAKET_INTERNAL_GRPC_TOKEN: GRPC_TOKEN,
  PEAKET_INTERNAL_TOKEN: HTTP_TOKEN,
};

const quietLog: AuthorityExtractionLog = { info: () => undefined, warn: () => undefined };
const deps = () => ({ clock: fakeClock({ now: NOW }), log: quietLog });

/** FULL에서 name을 뺀 설정. peaketEnv가 undefined면 PEAKET_ENV 자체가 없다(운영으로 본다, 계획 §3.7 감독 바로잡음 TR-01) */
const without = (name: string, peaketEnv?: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...FULL, ...(peaketEnv !== undefined ? { PEAKET_ENV: peaketEnv } : {}) };
  delete env[name];
  return env;
};

const request: DataRequestRecord = {
  requestId: '0194c3a0-0000-7000-8000-00000000d059',
  requestedBy: '0194c3a0-0000-7000-8000-0000000000f1',
  idempotencyKey: 'ct59-key',
  requestHash: 'c'.repeat(64),
  requester: 'POLICE',
  agencyName: '서울경찰청',
  kind: 'SUBSCRIBER',
  receivedAtMs: Date.parse('2026-12-01T00:00:00.000Z'),
  dueAtMs: Date.parse('2026-12-10T00:00:00.000Z'),
  legalBasis: '전기통신사업법 제83조 제3항',
  purpose: '수사',
  subjects: [{ kind: 'ACCOUNT_ID', value: '0194c3a0-0000-7000-8000-0000000000a1' }],
  dataItems: ['SUBSCRIBER_INFO', 'BOOKINGS'],
  periodFromMs: Date.parse('2026-11-01T00:00:00.000Z'),
  periodToMs: Date.parse('2026-12-01T00:00:00.000Z'),
  checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false },
  note: '',
  status: 'APPROVED',
  version: 3,
  createdAtMs: Date.parse('2026-12-01T00:00:00.000Z'),
  updatedAtMs: Date.parse('2026-12-01T00:00:00.000Z'),
};

const failureOf = async (p: Promise<unknown>): Promise<unknown> => p.then(() => 'resolved', (e: unknown) => e);
const thrownBy = (f: () => unknown): unknown => {
  try {
    f();
  } catch (e) {
    return e;
  }
  return 'returned';
};

describe('C-T59 ⑤ 조립: complianceExtractionFromEnv', () => {
  test('C-T59 ⑤ 조립 ⓐ local·ci에서 원천·저장소 설정이 비면 missing에 그 이름이 있고 던지지 않으며, 그때 셈·뽑기는 source-error다(값을 지어내지 않는다)', async () => {
    for (const peaketEnv of ['ci', 'local']) {
      const x = complianceExtractionFromEnv({ PEAKET_ENV: peaketEnv }, deps());
      try {
        expect({ peaketEnv, missing: [...x.missing].sort() }).toEqual({ peaketEnv, missing: expect.arrayContaining([...REQUIRED].sort()) });
        expect(x.documentBlobs).toBeUndefined();
        const e = await failureOf(x.extractor.extract({ request, dataItems: request.dataItems, periodFromMs: request.periodFromMs!, periodToMs: request.periodToMs! }));
        expect(e).toBeInstanceOf(AuthorityExtractionFailed);
        expect(e).toMatchObject({ result: 'source-error' });
        expect(await failureOf(x.counter.countRows({ request, dataItems: request.dataItems }))).toMatchObject({ result: 'source-error' });
      } finally {
        x.close();
      }
    }

    // 하나만 빠지면 그 이름 하나만 missing이다(양성 짝: 나머지는 배선됨)
    const onlyBucket = complianceExtractionFromEnv(without('PEAKET_COMPLIANCE_BUCKET', 'ci'), deps());
    try {
      expect(onlyBucket.missing).toEqual(['PEAKET_COMPLIANCE_BUCKET']);
      expect(onlyBucket.documentBlobs).toBeUndefined();
    } finally {
      onlyBucket.close();
    }
    const onlyCore = complianceExtractionFromEnv(without('PEAKET_CORE_GRPC_URL', 'ci'), deps());
    try {
      expect(onlyCore.missing).toEqual(['PEAKET_CORE_GRPC_URL']);
      expect(onlyCore.documentBlobs).toBeInstanceOf(S3ComplianceDocumentBlobs);
    } finally {
      onlyCore.close();
    }
  });

  test.each(['staging', 'prod', 'demo', undefined])('C-T59 ⑤ 조립 ⓐ PEAKET_ENV=%s(undefined는 설정 없음 = 운영)에서 원천·저장소 설정이 하나라도 비면 던지고, 글에 그 설정 이름이 있고 값·비밀은 없다', (peaketEnv) => {
    for (const name of REQUIRED) {
      const e = thrownBy(() => complianceExtractionFromEnv(without(name, peaketEnv), deps()));
      expect(e).toBeInstanceOf(Error);
      const message = (e as Error).message;
      expect({ name, has: message.includes(name) }).toEqual({ name, has: true });
      for (const value of [SECRET, GRPC_TOKEN, HTTP_TOKEN]) expect({ name, value, leaked: message.includes(value) }).toEqual({ name, value, leaked: false });
    }
    // 양성 짝: 다 있으면 던지지 않고 missing이 비며 제출 파일 저장소가 S3다
    const x = complianceExtractionFromEnv({ ...FULL, ...(peaketEnv !== undefined ? { PEAKET_ENV: peaketEnv } : {}) }, deps());
    try {
      expect(x.missing).toEqual([]);
      expect(x.documentBlobs).toBeInstanceOf(S3ComplianceDocumentBlobs);
    } finally {
      x.close();
    }
  });
});

const SOURCE = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
/** 주석을 뺀 코드(주석 속 이름에 속지 않게) */
const CODE = SOURCE.split('\n')
  .filter((l) => !l.trimStart().startsWith('//'))
  .join('\n');

/** at 위치의 여는 중괄호와 짝인 닫는 중괄호까지 */
function braceBlock(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  throw new Error('닫는 중괄호가 없다');
}

describe('C-T59 ⑤ 조립 ⓑ 시작 파일 경계', () => {
  test('C-T59 ⑤ 조립 ⓑ main.ts가 complianceExtractionFromEnv를 한 번 부르고, 그 결과의 셈·추출기·파일 저장소를 coreUrl 조건 밖 compliance 배선으로 넘긴다', () => {
    expect([...CODE.matchAll(/complianceExtractionFromEnv\(/g)]).toHaveLength(1);
    // 옛 조립(coreUrl이 있을 때만 compliance)을 남기지 않는다
    expect(CODE).not.toMatch(/coreUrl\s*\?\s*\{\s*compliance\s*:/);

    // 결과 이름: const x = …(…) 또는 const { counter, extractor, documentBlobs, … } = …(…)
    const named = /const\s+(\w+)\s*=\s*complianceExtractionFromEnv\(/.exec(CODE);
    const destructured = /const\s*\{([^}]*)\}\s*=\s*complianceExtractionFromEnv\(/.exec(CODE);
    expect(named !== null || destructured !== null).toBe(true);
    const refOf = (prop: 'counter' | 'extractor' | 'documentBlobs'): string => {
      if (named) return `${named[1]}.${prop}`;
      const part = destructured![1]!
        .split(',')
        .map((p) => p.trim())
        .find((p) => p === prop || p.startsWith(`${prop}:`) || p.startsWith(`${prop} :`));
      if (!part) throw new Error(`구조 분해에 ${prop}가 없다`);
      return part.includes(':') ? part.split(':')[1]!.trim() : prop;
    };

    // AppModule.register 인자 안의 compliance: { … } 덩어리
    const register = CODE.indexOf('AppModule.register(');
    expect(register).toBeGreaterThan(0);
    const key = CODE.indexOf('compliance:', register);
    expect(key).toBeGreaterThan(register);
    const block = braceBlock(CODE, CODE.indexOf('{', key));
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(block).toMatch(new RegExp(`authorityData\\s*:\\s*${esc(refOf('counter'))}\\b`));
    expect(block).toMatch(new RegExp(`authorityExtractor\\s*:\\s*${esc(refOf('extractor'))}\\b`));
    const blobs = refOf('documentBlobs');
    expect(block).toMatch(new RegExp(`documentBlobs\\s*:\\s*${esc(blobs)}\\b|[{,]\\s*${esc(blobs)}\\s*[},]`));
    // 이 compliance 덩어리는 coreUrl 조건식 안에 있지 않다(조건 밖이라 core 주소가 없어도 추출기가 넘어간다)
    const before = CODE.slice(Math.max(register, key - 80), key);
    expect(before).not.toMatch(/coreUrl\s*\?\s*\{?\s*$/);
  });
});
