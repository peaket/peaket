// F-06-3-notice N-T38 ① C-01~C-04: 파트너 알림 내부 입구(시험 담당, 2026-12-14). 계획 docs/review/plans/F-06-3-notice.md §2.2·§4.1.
// 정본: docs/features/notify.md §4.16 '입구'·'중복 열쇠', docs/security/asvs/notify.md '설계 상태(2026-12-14, F-06-3-notice)'.
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { KST, noticeBody, noticeIdOf, partnerNoticeStage } from './partner-notice-support.js';

const open: Awaited<ReturnType<typeof partnerNoticeStage>>[] = [];
const stage = async () => {
  const s = await partnerNoticeStage();
  open.push(s);
  return s;
};
afterEach(async () => {
  for (const s of open.splice(0)) await s.svc.close().catch(() => undefined);
});

describe('F-06-3 NOTICE N-T38 파트너 알림 입구', () => {
  test('F-06-3 NOTICE N-T38 ① C-01 맞는 요청은 202로 한 행을 적고, 같은 요청은 중복으로 답한다 [ASVS v5.0.0-2.3.3]', async () => {
    const s = await stage();
    const promoterId = s.seller();
    const body = noticeBody(promoterId);
    const first = await s.post(body);
    expect(first.statusCode, first.payload).toBe(202);
    expect(JSON.parse(first.payload)).toStrictEqual({ created: 1, duplicate: 0 });
    const again = await s.post(body);
    expect(again.statusCode).toBe(202);
    expect(JSON.parse(again.payload)).toStrictEqual({ created: 0, duplicate: 1 });

    expect(s.store.rows.size).toBe(1);
    const row = s.row(body['noticeId'] as string)!;
    // 쓸모 기한은 미룬 지급일의 KST 자정 끝이다(docs/data.md partner_notification)
    expect(row).toMatchObject({ dedupKey: body['noticeId'], kind: 'PAYOUT_POSTPONED', promoterId, status: 'PENDING', attempts: 0, leaseUntil: null, lastError: null, providerMessageId: null, finishedAt: null, expiresAt: new Date(KST('2026-12-03T00:00:00')) });
    expect(row.vars).toStrictEqual({ payoutDate: '2026-12-02' });
  });

  test('F-06-3 NOTICE N-T38 ① C-01 이메일이 비어 있는 판매자도 202로 받는다(보낼 때 다시 읽는다)', async () => {
    const s = await stage();
    const r = await s.post(noticeBody(s.seller(null)));
    expect(r.statusCode, r.payload).toBe(202);
    expect(s.store.rows.size).toBe(1);
  });

  test('F-06-3 NOTICE N-T38 ① C-02 같은 열쇠에 다른 날짜가 오면 중복으로 답하고 처음 날짜와 기한이 남는다', async () => {
    const s = await stage();
    const body = noticeBody(s.seller());
    await s.post(body);
    const before = structuredClone(s.row(body['noticeId'] as string));
    expect(before?.vars).toEqual({ payoutDate: '2026-12-02' });
    const other = await s.post({ ...body, payoutDate: '2026-12-07' });
    expect(other.statusCode).toBe(202);
    expect(JSON.parse(other.payload)).toStrictEqual({ created: 0, duplicate: 1 });
    expect(s.row(body['noticeId'] as string)).toEqual(before);
  });

  test.each([
    { name: '없으면', token: null },
    { name: '틀리면', token: 'notice-core-interna1' },
    { name: '비어 있으면', token: '' },
  ])('F-06-3 NOTICE N-T38 ① C-03 내부 토큰이 $name 401이고 행을 만들지 않는다 [ASVS v5.0.0-8.2.1]', async ({ token }) => {
    const s = await stage();
    const r = await s.post(noticeBody(s.seller()), token);
    expect(r.statusCode).toBe(401);
    expect(s.store.rows.size).toBe(0);
  });

  test('F-06-3 NOTICE N-T38 ① C-04 모양·날짜·판매자가 틀린 요청은 422 invalid-notify-event이고 행을 만들지 않는다 [ASVS v5.0.0-2.2.1]', async () => {
    const s = await stage();
    const promoterId = s.seller();
    const other = s.seller();
    const { payoutDate: _date, ...noDate } = noticeBody(promoterId);
    const bad: Record<string, unknown> = {
      '모르는 종류': noticeBody(promoterId, { type: 'PAYOUT_HELD' }),
      '정의 밖 칸(주소)': noticeBody(promoterId, { email: 'attacker@example.com' }),
      '정의 밖 칸(까닭)': noticeBody(promoterId, { reason: '승인자가 자리에 없음' }),
      '없는 날짜': noticeBody(promoterId, { payoutDate: '2026-02-30' }),
      '줄바꿈이 든 날짜': noticeBody(promoterId, { payoutDate: '2026-12-02\r\nBcc: x@example.com' }),
      '시각이 붙은 날짜': noticeBody(promoterId, { payoutDate: '2026-12-02T00:00:00Z' }),
      '날짜 없음': noDate,
      '열쇠의 판매자와 다른 판매자': { ...noticeBody(promoterId), promoterId: other },
      '열쇠의 앞부분이 다름': noticeBody(promoterId, { noticeId: `payout-held:${randomUUID()}:${promoterId}` }),
      '열쇠의 묶음이 UUID가 아님': noticeBody(promoterId, { noticeId: `payout-postponed:batch-1:${promoterId}` }),
      '열쇠 뒤에 붙은 글': noticeBody(promoterId, { noticeId: `${noticeIdOf(randomUUID(), promoterId)}:again` }),
      '없는 판매자': noticeBody(randomUUID()),
      '배열': [noticeBody(promoterId)],
    };
    for (const [name, body] of Object.entries(bad)) {
      const r = await s.post(body);
      expect({ name, status: r.statusCode }).toEqual({ name, status: 422 });
      expect((JSON.parse(r.payload) as { type: string }).type, name).toMatch(/invalid-notify-event$/);
      expect(r.payload, name).not.toContain('attacker@example.com');
    }
    expect(s.store.rows.size).toBe(0);
  });
});
