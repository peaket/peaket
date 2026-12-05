// 계약에서 만든 스키마가 계약대로 받고 거르는지 본다(바깥 행동, docs/api/guidelines.md §1, 기술 검토 중간-085)
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CaseRequested, OrderEvent, PaymentEvent, RumSample } from '@peaket/contracts/asyncapi';
import { avroSchemas } from '@peaket/contracts/avro';
import { BehaviorSummary, PaymentAcceptToss, Problem } from '@peaket/contracts/openapi/model';
import { CreateQueueLobbyParticipantResponse } from '@peaket/contracts/openapi/queue';

describe('OpenAPI 구성 요소 스키마', () => {
  test('중간085_Problem본문을받고_상태코드가숫자가아니면_거른다', () => {
    const p = { type: 'https://peaket.example/problems/seat-already-held', title: '이미 잡힌 좌석', status: 409, suggestedSeats: ['A-1'] };
    expect(Problem.parse(p)).toEqual(p);
    expect(Problem.safeParse({ ...p, status: '409' }).success).toBe(false);
  });

  test('중간085_행동신호요약_필수칸·열거·범위·없는칸을_계약대로거른다', () => {
    const ok = { v: 1, windowMs: 60000, pointerMoves: 12 };
    expect(BehaviorSummary.parse(ok)).toEqual(ok);
    expect(BehaviorSummary.safeParse({ v: 1 }).success).toBe(false); // windowMs 필수
    expect(BehaviorSummary.safeParse({ v: 2, windowMs: 1 }).success).toBe(false); // v는 1만
    expect(BehaviorSummary.safeParse({ v: 1, windowMs: 3600001 }).success).toBe(false); // 최대 3,600,000
    expect(BehaviorSummary.safeParse({ v: 1, windowMs: 1, rawKeys: 'abc' }).success).toBe(false); // additionalProperties: false
  });

  test('중간085_토스결제접수_결제사열거와필수칸', () => {
    expect(PaymentAcceptToss.safeParse({ pg: 'TOSS', paymentKey: 'k', amount: 55000 }).success).toBe(true);
    expect(PaymentAcceptToss.safeParse({ pg: 'PORTONE', paymentKey: 'k', amount: 55000 }).success).toBe(false);
    expect(PaymentAcceptToss.safeParse({ pg: 'TOSS', paymentKey: 'k' }).success).toBe(false);
  });
});

describe('OpenAPI 작업별 스키마', () => {
  test('중간085_로비입장응답_추가검증사유는_열거값이나null만받는다', () => {
    expect(CreateQueueLobbyParticipantResponse.safeParse({ lobbyToken: 't', verificationReason: null }).success).toBe(true);
    expect(CreateQueueLobbyParticipantResponse.safeParse({ lobbyToken: 't', verificationReason: 'RAPID_REQUESTS' }).success).toBe(true);
    expect(CreateQueueLobbyParticipantResponse.safeParse({ lobbyToken: 't', verificationReason: 'UNKNOWN' }).success).toBe(false);
  });
});

describe('AsyncAPI 메시지 본문 스키마', () => {
  const order = {
    eventId: 'evt-1', orderId: 'ord-1', accountId: 'acc-1', type: 'CREATED', amount: 110000, seatIds: ['A-1'],
    items: [{ seatId: 'A-1', tierId: 'R', sectionId: 'A', price: 110000 }], seatAssignment: 'PICK',
    occurredAt: '2026-11-01T10:00:00+09:00', eventKey: '0190f3a1-7c2e-7a00-8000-000000000001',
  };

  test('중간085_주문사건_필수칸이빠지거나_종류가열거밖이면_거른다', () => {
    expect(OrderEvent.safeParse(order).success).toBe(true);
    const { eventKey: _drop, ...noKey } = order;
    expect(OrderEvent.safeParse(noKey).success).toBe(false);
    expect(OrderEvent.safeParse({ ...order, type: 'SHIPPED' }).success).toBe(false);
  });

  test('중간085_주문사건_가명칸계산실패표시는_기본값false다', () => {
    expect(OrderEvent.parse(order).refMissing).toBe(false);
  });

  test('R-T16 CaseRequested는 KOPIS_REPORT_FAILED kind를 받고 모르는 kind·비UUID eventKey·필수 칸 누락을 거른다', () => {
    const base = {
      eventKey: '08f57742-fb0f-8359-a149-ba3587a323d1',
      kind: 'KOPIS_REPORT_FAILED',
      sourceId: '2026-12-01:evt-1',
      category: 'REPORT_OVERDUE',
      followUp: false,
      hold: false,
      createdAt: '2026-12-03T00:00:00.000Z',
    };
    expect(CaseRequested.safeParse(base).success).toBe(true);
    expect(CaseRequested.safeParse({ ...base, kind: 'NOT_A_KIND' }).success).toBe(false);
    expect(CaseRequested.safeParse({ ...base, eventKey: 'not-uuid' }).success).toBe(false);
    const { sourceId: _sourceId, ...noSource } = base;
    expect(CaseRequested.safeParse(noSource).success).toBe(false);
  });

  test('R-T16 CaseRequested Avro enum에도 KOPIS_REPORT_FAILED가 있다', () => {
    const schema = avroSchemas['peaket.support.CaseRequested'] as { fields: Array<{ name: string; type: { symbols?: string[] } }> };
    const kind = schema.fields.find((f) => f.name === 'kind');
    expect(kind?.type.symbols).toContain('KOPIS_REPORT_FAILED');
  });

  test('P-T50_리뷰 고침 L8: 결제 사건의 refMissing 설명에 카드 모양 오류가 있다(asyncapi·Avro 함께)', () => {
    expect(PaymentEvent.shape.refMissing.description).toContain('카드 정보 모양');
    const avsc = JSON.parse(readFileSync(new URL('../../../docs/api/avro/peaket/trade/PaymentEvent.avsc', import.meta.url), 'utf8')) as { fields: { name: string; doc?: string }[] };
    expect(avsc.fields.find((f) => f.name === 'refMissing')?.doc).toContain('카드 정보 모양');
  });

  test('중간085_브라우저지표묶음_형식판은2만받는다', () => {
    const rum = { schemaVersion: 2, eventKey: '0190f3a1-7c2e-7a00-8000-000000000002', app: 'web', route: '/events/[id]' };
    expect(RumSample.safeParse(rum).success).toBe(true);
    expect(RumSample.safeParse({ ...rum, schemaVersion: 1 }).success).toBe(false);
  });
});
