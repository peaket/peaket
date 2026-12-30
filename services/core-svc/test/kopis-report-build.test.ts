// 공연예술통합전산망 하루치 본문 만들기(R-T16 ②, AC-02, docs/features/transfer-refund.md §2.4 '보내는 것'(공연법 시행규칙 §2의 10개 항목),
// ADR-0433, 계획 docs/review/plans/F-07-16.md §3.3 [가정] 본문, ASVS v5.0.0-1.2.3·1.3.3).
// - 10개 항목: 명칭·종류, 기간·장소, 시간, 예매·결제 금액, 관람자 수, 관람 가능 연령, 출연진·제작진·기획사·제작사, 좌석 등급·요금, 입장권 판매처, 안내 사항.
// - audienceCount = ticketCount − refundedTicketCount, ticketSeller는 고정 'PEAKET' [가정], 빈 선택 칸은 null.
// - 글 칸 상한(명칭 200·안내 1,000·이름 하나 100자 [가정])을 넘으면 조용히 자르지 않고 REJECTED로 거부한다.
// - 본문에는 원장 숫자 여섯(ledger)도 싣는다: 받는 쪽이 '보낸 본문의 원장 숫자로 다시 센 해시'(ADR-0433 결정 3, AC-10)를 셀 수 있어야 해서다(계획 §3.3에 없던 칸, 계획 '실패 확인' 절에 적음).
import { describe, expect, test } from 'vitest';
import { buildDailyReport } from '../src/modules/kopis/index.js';
import { EVENT_A, facts, harness, kst, totals } from './kopis-doubles.js';
import { independentLedgerHash } from './kopis-simulator.js';

const DAY = '2026-12-01';

/** 던진 오류의 code(던지지 않으면 'NOT_THROWN') */
function thrownCode(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return (err as { code?: unknown }).code;
  }
  return 'NOT_THROWN';
}

describe('R-T16 ② buildDailyReport 본문 10개 항목', () => {
  test('R-T16 ② 한 회차 하루치 본문에 10개 항목과 날짜·회차·원장 대조 해시·원장 숫자가 모두 있다', () => {
    const t = totals(EVENT_A, { approvedCount: 4, ticketCount: 9, approvedAmount: 1_254_000, refundedCount: 1, refundedTicketCount: 2, refundedAmount: 286_000 });
    const f = facts(EVENT_A);
    const report = buildDailyReport(DAY, t, f);
    expect(report).toEqual({
      reportDate: DAY,
      eventId: EVENT_A,
      ledgerHash: independentLedgerHash(DAY, EVENT_A, t),
      ledger: { approvedCount: 4, ticketCount: 9, approvedAmount: 1_254_000, refundedCount: 1, refundedTicketCount: 2, refundedAmount: 286_000 },
      items: {
        // 1 명칭·종류
        title: '피켓 겨울 콘서트 "첫눈"',
        genre: '콘서트',
        // 2 기간·장소
        periodStart: '2026-12-01',
        periodEnd: '2026-12-03',
        placeName: '피켓홀',
        // 3 시간
        startsAt: '2026-12-01T10:00:00.000Z',
        // 4 예매·결제 금액
        approvedAmount: 1_254_000,
        refundedAmount: 286_000,
        // 5 관람자 수 = 표 수 − 환급 표 수
        audienceCount: 7,
        freeAudienceCount: 0,
        // 6 관람 가능 연령
        ageRating: '만 7세 이상',
        // 7 출연진·제작진·기획사·제작사
        cast: ['김가수', '이연주'],
        producer: '(주)피켓프로덕션',
        promoterName: '(주)스텔라엔터테인먼트',
        // 8 좌석 등급·요금
        tiers: [
          { name: 'VIP', price: 154_000 },
          { name: 'R', price: 132_000 },
        ],
        // 9 입장권 판매처
        ticketSeller: 'PEAKET',
        // 10 안내 사항
        notice: '공연 시작 뒤 입장이 제한됩니다.',
      },
    });
  });

  test('RS-T17 ③ 초대권은 관람자 수에 들고 무료 관람자 수로 따로 나오며, 금액과 원장 대조 해시는 그대로다', () => {
    const paid = totals(EVENT_A, { ticketCount: 12, refundedTicketCount: 2 });
    const report = buildDailyReport(DAY, { ...paid, invitations: { issued: 5, ended: 1 } }, facts(EVENT_A));
    expect([report.items.audienceCount, report.items.freeAudienceCount]).toEqual([14, 4]);
    expect(report.ledgerHash).toBe(independentLedgerHash(DAY, EVENT_A, paid));
    expect(report.ledger).not.toHaveProperty('invitations');
  });

  test('R-T16 ② 관람자 수는 표 수에서 환급 표 수를 뺀 값이다(환급이 없으면 표 수 그대로)', () => {
    expect(buildDailyReport(DAY, totals(EVENT_A, { ticketCount: 12, refundedTicketCount: 5 }), facts(EVENT_A)).items.audienceCount).toBe(7);
    expect(buildDailyReport(DAY, totals(EVENT_A, { ticketCount: 12, refundedCount: 0, refundedTicketCount: 0, refundedAmount: 0 }), facts(EVENT_A)).items.audienceCount).toBe(12);
  });

  test('R-T16 ② 빈 선택 칸(관람 연령·제작사·안내 사항)은 칸을 빼지 않고 null로 싣는다', () => {
    const report = buildDailyReport(DAY, totals(EVENT_A), facts(EVENT_A, { ageRating: null, producer: null, notice: null, cast: [] }));
    expect(Object.keys(report.items)).toEqual(expect.arrayContaining(['ageRating', 'producer', 'notice']));
    expect({ ageRating: report.items.ageRating, producer: report.items.producer, notice: report.items.notice, cast: report.items.cast }).toEqual({
      ageRating: null,
      producer: null,
      notice: null,
      cast: [],
    });
  });

  test('R-T16 ② 상한과 같은 길이(명칭 200·안내 1,000·이름 100자)는 그대로 싣는다(자르지 않는다)', () => {
    const title = '가'.repeat(200);
    const notice = '나'.repeat(1_000);
    const name = '다'.repeat(100);
    const report = buildDailyReport(DAY, totals(EVENT_A), facts(EVENT_A, { title, notice, cast: [name], producer: name, promoterName: name }));
    expect(report.items.title).toBe(title);
    expect(report.items.notice).toBe(notice);
    expect(report.items.cast).toEqual([name]);
    expect(report.items.producer).toBe(name);
    expect(report.items.promoterName).toBe(name);
  });

  test('R-T16 ② 상한을 넘는 글은 조용히 자르지 않고 REJECTED로 거부한다', () => {
    const over = [
      ['명칭 201자', { title: '가'.repeat(201) }],
      ['안내 1,001자', { notice: '나'.repeat(1_001) }],
      ['출연진 이름 하나 101자', { cast: ['김가수', '다'.repeat(101)] }],
      ['제작사 101자', { producer: '라'.repeat(101) }],
      ['기획사 101자', { promoterName: '마'.repeat(101) }],
    ] as const;
    for (const [label, o] of over) {
      expect(thrownCode(() => buildDailyReport(DAY, totals(EVENT_A), facts(EVENT_A, o))), label).toBe('REJECTED');
    }
  });
});

describe('R-T16 ② 상한 넘는 회차는 보내지 않고 REJECTED 실패로 남긴다', () => {
  test('R-T16 ② 명칭이 상한을 넘는 회차는 전산망에 보내지 않고 기록이 RETRYING·last_error REJECTED다', async () => {
    const h = harness({ facts: [facts(EVENT_A, { title: '가'.repeat(201) })] });
    await h.ledger.reconcile(DAY, [totals(EVENT_A)]);
    const result = await h.runAt('2026-12-02T10:00');
    const { gateway, store } = h;
    expect(gateway.sent).toEqual([]);
    expect(result).toMatchObject({ sent: 0, failed: 1 });
    expect(await store.rows()).toEqual([
      expect.objectContaining({ reportDate: DAY, eventId: EVENT_A, status: 'RETRYING', attempts: 1, lastError: 'REJECTED', firstFailedAt: new Date(kst('2026-12-02T10:00')), sentAt: null }),
    ]);
  });
});
