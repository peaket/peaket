// 판매자 정보 변경 결정 감사 기록 받기(J-T43 ⑤, F-07-9-audit, ADR-0341 결정 7, settlement §8 '판매자 정보 변경 결정' 행·§13 J-T43).
// core-svc가 승인·반려한 seller_profile_change 행을 POST /internal/v1/ops/audit-records(recordType SELLER_PROFILE_CHANGE_DECIDED)로 보낸다.
// ops는 여섯 칸(파트너 ID·결정자 계정 ID·결정·요청한 칸 이름·identityReviewRequired·사유 SHA-256)만 받고,
// 목록 밖 칸(판매자 7항목 값·사유 원문·근거 서류·changes)과 칸마다 허용 값 밖은 400이며 아무것도 쓰지 않는다. 같은 사건 키는 체인 행 하나다.
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-08T01:00:00.000Z');
/** 시스템 행위자의 가명 참조(모든 자리가 0인 UUID, ADR-0340 결정 8) */
const SYSTEM_REF = '00000000-0000-0000-0000-000000000000';
/** 판매자 정보 7항목의 칸 이름(settlement §8 '요청한 칸 이름', openapi SellerChangeRequest.changes[].field) */
const SEVEN_FIELDS = ['legalName', 'representative', 'address', 'phone', 'email', 'businessRegNo', 'mailOrderReportNo'];
const opened: Array<Awaited<ReturnType<typeof createService>>> = [];
afterEach(async () => {
  for (const s of opened.splice(0)) await s.close();
  vi.unstubAllEnvs();
});

async function harness() {
  const token = `it-${randomUUID()}`;
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', token);
  const audit = new MemoryAuditChain();
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: audit }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  opened.push(svc);
  const post = (body: unknown, headers: Record<string, string> = { 'x-peaket-internal-token': token }) =>
    svc.http.inject({ method: 'POST', url: '/internal/v1/ops/audit-records', headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
  return { audit, post };
}

/** 사유 SHA-256은 시험이 실행 중에 만든다(글자 그대로 적지 않는다) */
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** core-svc가 보내는 본문(settlement §13 J-T43 ②: 사건 키 seller-profile-change:{요청 ID}:decided, 기록 ID = 요청 ID, 일어난 시각 = 결정 시각) */
function decided(payload: Record<string, unknown> = {}) {
  const requestId = randomUUID();
  return {
    eventKey: `seller-profile-change:${requestId}:decided`,
    recordType: 'SELLER_PROFILE_CHANGE_DECIDED',
    recordId: requestId,
    payload: {
      promoterId: randomUUID(),
      actorAccountId: randomUUID(),
      decision: 'APPLIED',
      fields: ['legalName', 'phone'],
      identityReviewRequired: true,
      reasonSha256: sha256('사업자등록증과 대조했습니다'),
      ...payload,
    },
    occurredAt: new Date(NOW - 60_000).toISOString(),
  };
}

/** payload에서 칸 하나를 뺀다 */
function without(key: string) {
  const body = decided();
  const payload: Record<string, unknown> = { ...body.payload };
  delete payload[key];
  return { ...body, payload };
}

describe('J-T43 ⑤ SELLER_PROFILE_CHANGE_DECIDED 감사 받기', () => {
  test('J-T43 ⑤ 승인·반려를 202로 받아 행위자 SYSTEM의 체인 행 하나로 남기고, 같은 사건 키의 두 번째는 같은 seq·duplicate다 [ASVS v5.0.0-16.3.3]', async () => {
    const h = await harness();
    const applied = decided({ fields: SEVEN_FIELDS });
    const rejected = decided({ decision: 'REJECTED', fields: ['phone'], identityReviewRequired: false, reasonSha256: sha256('신고증이 확인되지 않았습니다') });

    const first = await h.post(applied);
    expect([first.statusCode, JSON.parse(first.payload)]).toEqual([202, { accepted: true, duplicate: false, seq: 1 }]);
    const second = await h.post(rejected);
    expect([second.statusCode, JSON.parse(second.payload)]).toEqual([202, { accepted: true, duplicate: false, seq: 2 }]);
    // 바로 보내기와 재전송 고리가 같은 결정을 다시 보내도 체인 행은 하나다(J-T43 ⑥의 ops 쪽)
    const again = await h.post(applied);
    expect([again.statusCode, JSON.parse(again.payload)]).toEqual([202, { accepted: true, duplicate: true, seq: 1 }]);

    expect(h.audit.entries).toHaveLength(2);
    expect(h.audit.entries[0]).toMatchObject({ seq: 1, recordType: 'SELLER_PROFILE_CHANGE_DECIDED', recordId: applied.recordId });
    expect(h.audit.entries[0]!.record.payload).toEqual({ ...applied.payload, eventKey: applied.eventKey, occurredAt: applied.occurredAt, actorRef: SYSTEM_REF, actorRole: 'system' });
    expect(h.audit.entries[1]).toMatchObject({ seq: 2, recordType: 'SELLER_PROFILE_CHANGE_DECIDED', recordId: rejected.recordId });
    expect(h.audit.entries[1]!.record.payload).toEqual({ ...rejected.payload, eventKey: rejected.eventKey, occurredAt: rejected.occurredAt, actorRef: SYSTEM_REF, actorRole: 'system' });
  });

  test('J-T43 ⑤ 칸 이름 1개·7개는 받는다(경계값)', async () => {
    const h = await harness();
    for (const fields of [['email'], SEVEN_FIELDS]) {
      const r = await h.post(decided({ fields, identityReviewRequired: fields.includes('legalName') }));
      expect(r.statusCode, `${fields.length}개`).toBe(202);
    }
    expect(h.audit.entries).toHaveLength(2);
  });

  test('J-T43 ⑤ 목록 밖 칸, 모르는 결정, 비었거나 8개이거나 모르는 칸 이름, 64자리 소문자 16진이 아닌 사유 SHA-256, uuid 아닌 결정자 ID는 400이고 감사 기록이 생기지 않는다 [ASVS v5.0.0-16.2.5] [ASVS v5.0.0-16.3.3]', async () => {
    const h = await harness();
    const hash = sha256('사업자등록증과 대조했습니다');
    const cases: [string, unknown][] = [
      // 목록 밖 칸: 판매자 7항목 값·사유 원문·근거 서류·바꾼 값 묶음·계좌번호
      ['상호 값 칸', decided({ legalName: '(주)피켓공연 새이름' })],
      ['전화 값 칸', decided({ phone: '02-1111-2222' })],
      ['이메일 값 칸', decided({ email: 'new-seller@example.test' })],
      ['사유 원문 칸', decided({ reason: '사업자등록증과 대조했습니다' })],
      ['근거 서류 칸', decided({ evidenceRef: '사업자등록증 2026-12' })],
      ['바꾼 값 묶음 칸', decided({ changes: [{ field: 'phone', newValue: '02-1111-2222' }] })],
      ['계좌번호 칸', decided({ accountNumber: '110987654321' })],
      ['결정자 역할 칸', decided({ actorRole: 'operator' })],
      // 결정
      ['검토 중 결정', decided({ decision: 'IN_REVIEW' })],
      ['결정 소문자', decided({ decision: 'applied' })],
      // 칸 이름
      ['칸 이름 빔', decided({ fields: [] })],
      ['칸 이름 8개', decided({ fields: [...SEVEN_FIELDS, 'legalName'] })],
      ['모르는 칸 이름', decided({ fields: ['accountNumber'] })],
      ['칸 이름이 배열 아님', decided({ fields: 'phone' })],
      // 사유 SHA-256
      ['사유 해시 63자', decided({ reasonSha256: hash.slice(0, 63) })],
      ['사유 해시 65자', decided({ reasonSha256: `${hash}0` })],
      ['사유 해시 대문자', decided({ reasonSha256: hash.toUpperCase() })],
      ['사유 해시 16진 아님', decided({ reasonSha256: `${hash.slice(0, 63)}g` })],
      // 결정자·파트너 ID
      ['결정자 ID가 UUID 아님', decided({ actorAccountId: 'admin' })],
      ['파트너 ID가 UUID 아님', decided({ promoterId: 'stella' })],
      // 상호·대표자 변경 여부
      ['identityReviewRequired가 글', decided({ identityReviewRequired: 'true' })],
      // 빠진 칸
      ['사유 해시 빠짐', without('reasonSha256')],
      ['칸 이름 빠짐', without('fields')],
      ['결정 빠짐', without('decision')],
    ];
    for (const [label, body] of cases) {
      const r = await h.post(body);
      expect(r.statusCode, label).toBe(400);
    }
    // 내부 토큰 없이는 받지 않는다
    expect((await h.post(decided(), {})).statusCode).toBe(403);
    expect(h.audit.entries).toEqual([]);
    // 대조: 같은 모양의 바른 본문은 받는다(위 거부가 '모르는 종류' 하나 때문이 아니라 칸 규칙 때문인지 본다, J-T40 ⑦ 선례)
    const ok = await h.post(decided());
    expect([ok.statusCode, JSON.parse(ok.payload)]).toEqual([202, { accepted: true, duplicate: false, seq: 1 }]);
    expect(h.audit.entries).toHaveLength(1);
  });
});
