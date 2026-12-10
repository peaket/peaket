// F07P ① 미수금 목록 계약이 파트너 이름(promoterName)을 싣는지 본다(F-07-15-partner, settlement §7·§9, d5 §7.10, guidelines §3).
// 정본: docs/api/openapi.yaml `Receivable`, docs/features/settlement.md §9, docs/design/d5-screen-blueprint.md §7.10.
// 더하기만 하는 읽기 전용 칸이라 옛 응답(칸 없음)도 읽고, 없거나 null이면 화면이 promoterId를 대신 보인다.
// 구현 전에는 생성 스키마가 모르는 칸을 지워 이름이 사라지고, openapi에도 칸이 없어 실패한다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { Receivable } from '@peaket/contracts/openapi/model';
import { ListOpsReceivablesResponse } from '@peaket/contracts/openapi/ops';

/** openapi `Receivable`의 기존 칸. F07P ①은 promoterName만 더한다(계획 §3.1). */
const receivable = {
  receivableId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01',
  promoterId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02',
  pg: 'TOSS',
  cause: 'REFUND_AFTER_PAYOUT',
  eventId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e03',
  amount: 500_000,
  remaining: 445_000,
  status: 'OPEN',
  createdAt: '2026-12-01T03:00:00.000Z',
} as const;

describe('F07P ① 미수금 목록 계약의 파트너 이름', () => {
  test('F07P ① Receivable은 파트너 이름을 보존하고 null·옛 모양을 읽으며 문자열이 아닌 값을 거절한다', () => {
    // 판매 승인 때 받은 이름을 그대로 돌려준다(스키마가 모르는 칸으로 지우지 않는다).
    const named = Receivable.parse({ ...receivable, promoterName: '피켓 공연' });
    expect(named).toEqual({ ...receivable, promoterName: '피켓 공연' });

    // 이름이 없으면 null이다. 화면은 promoterId를 대신 보인다(계획 §3.1).
    expect(Receivable.parse({ ...receivable, promoterName: null }).promoterName).toBeNull();

    // 판매자 확인 전이거나 옛 서버가 칸을 빼고 줘도 읽는다(필수 아님).
    const oldShape = Receivable.parse(receivable);
    expect(oldShape).toEqual(receivable);
    expect(oldShape).not.toHaveProperty('promoterName');

    // 문자열도 null도 아니면 계약 위반이다.
    for (const bad of [42, true, 1.5, { legalName: '피켓 공연' }, ['피켓 공연']]) {
      expect(Receivable.safeParse({ ...receivable, promoterName: bad }).success, `promoterName=${JSON.stringify(bad)}`).toBe(false);
    }
  });

  test('F07P ① 목록 응답은 항목의 파트너 이름을 지우지 않고 null도 그대로 싣는다', () => {
    const named = { ...receivable, promoterName: '피켓 공연' };
    const unnamed = { ...receivable, receivableId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e04', promoterName: null };
    const page = ListOpsReceivablesResponse.parse({ items: [named, unnamed], nextCursor: 'c2' });

    expect(page.items?.[0]?.promoterName).toBe('피켓 공연');
    expect(page.items?.[1]?.promoterName).toBeNull();
    expect(page.items).toEqual([named, unnamed]);
    expect(page.nextCursor).toBe('c2');
  });

  test('F07P ① openapi Receivable은 promoterName을 읽기 전용 nullable 칸으로 선언하고 필수에서 뺀다', () => {
    const doc = parse(readFileSync(new URL('../../../docs/api/openapi.yaml', import.meta.url), 'utf8')) as {
      components: { schemas: Record<string, { required?: string[]; properties?: Record<string, { type?: unknown; readOnly?: boolean }> }> };
    };
    const schema = doc.components.schemas['Receivable'];
    expect(schema, 'openapi에 Receivable 스키마가 없다').toBeDefined();

    const property = schema?.properties?.['promoterName'];
    expect(property, 'openapi Receivable에 promoterName 칸이 없다').toBeDefined();
    expect(property?.type).toEqual(['string', 'null']);
    expect(property?.readOnly).toBe(true);
    // 더하기만 하는 선택 칸이라 required에 넣지 않는다(옛 서버·옛 생성물과 호환).
    expect(schema?.required ?? []).not.toContain('promoterName');
  });
});
