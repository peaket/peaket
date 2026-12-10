// F07C ① 미수금 목록 계약(cursor·status·nextCursor·400) 시험(F-07-15-cursor, GAT-130, J-T32, settlement §7·§9).
// 정본: docs/api/openapi.yaml `listOpsReceivables`, docs/api/guidelines.md §3(커서는 nextCursor null로만 끝난다).
// 구현 전에는 생성 스키마가 모르는 status를 지우고 openapi에 status 매개변수·400 응답·정렬 설명이 없어 실패한다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { ListOpsReceivablesQueryParams, ListOpsReceivablesResponse } from '@peaket/contracts/openapi/ops';

/** openapi `Receivable`의 기존 칸. F07C ①은 목록의 cursor·status·nextCursor만 본다 */
const receivable = {
  receivableId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01',
  promoterId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02',
  pg: 'TOSS',
  cause: 'REFUND_AFTER_PAYOUT',
  amount: 500_000,
  remaining: 445_000,
  status: 'OPEN',
  createdAt: '2026-12-01T03:00:00.000Z',
} as const;

describe('F07C ① 미수금 목록 계약', () => {
  test('F07C ① 목록 쿼리는 cursor·limit·status를 보존하고 OPEN·BILLED 밖의 상태를 거절한다', () => {
    const query = { cursor: 'c1', limit: 100, status: ['OPEN', 'BILLED'] };
    expect(ListOpsReceivablesQueryParams.parse(query)).toEqual(query);

    // 상태 필터는 OPEN·BILLED만 받는다(계획 §3.2). 모르는 값·섞인 값·빈 값은 거절한다.
    for (const status of [['CLOSED'], ['WRITTEN_OFF'], ['OPEN', 'CLOSED'], ['OPEN', 'BILLED', 'CLOSED']]) {
      expect(ListOpsReceivablesQueryParams.safeParse({ status }).success, `status=${status.join(',')}`).toBe(false);
    }
    for (const status of ['', 'OPEN', 'OPEN,BILLED']) {
      expect(ListOpsReceivablesQueryParams.safeParse({ status }).success, `문자열 status=${JSON.stringify(status)}`).toBe(false);
    }

    // limit 경계는 1~100이다(guidelines §3).
    for (const limit of [0, 101, 1.5]) {
      expect(ListOpsReceivablesQueryParams.safeParse({ limit }).success, `limit=${limit}`).toBe(false);
    }
    for (const limit of [1, 50, 100]) {
      expect(ListOpsReceivablesQueryParams.safeParse({ limit }).success, `limit=${limit}`).toBe(true);
    }
  });

  test('F07C ① 목록 응답은 nextCursor를 문자열이나 null로 싣고 빈 문자열을 계약으로 막지 않는다', () => {
    const next = ListOpsReceivablesResponse.parse({ items: [receivable], nextCursor: 'next' });
    expect(next.nextCursor).toBe('next');
    expect(next.items?.[0]).toEqual(receivable);

    const end = ListOpsReceivablesResponse.parse({ items: [receivable], nextCursor: null });
    expect(end.nextCursor).toBeNull();

    // nextCursor를 빠뜨린 옛 모양도 읽는다(더하기만 하는 칸).
    const old = ListOpsReceivablesResponse.parse({ items: [receivable] });
    expect(old.nextCursor ?? null).toBeNull();
  });

  test('F07C ① openapi는 status 매개변수·400 응답·최신 발생순과 커서 설명을 선언한다', () => {
    const doc = parse(readFileSync(new URL('../../../docs/api/openapi.yaml', import.meta.url), 'utf8')) as {
      paths: Record<string, { get: Record<string, unknown> }>;
    };
    const op = doc.paths['/v1/ops/receivables']?.get as {
      description?: string;
      parameters?: { name?: string; in?: string; style?: string; explode?: boolean; $ref?: string; schema?: { type?: string; items?: { enum?: string[] } } }[];
      responses?: Record<string, unknown>;
    };
    expect(op, 'openapi에 listOpsReceivables가 없다').toBeDefined();

    const params = op.parameters ?? [];
    // 커서·limit 매개변수는 이미 있다(계획 §0.1). 구현이 지우면 계약이 깨진다.
    expect(params.some((p) => p.$ref?.endsWith('/Cursor'))).toBe(true);
    expect(params.some((p) => p.$ref?.endsWith('/Limit'))).toBe(true);

    const status = params.find((p) => p.name === 'status');
    expect(status, 'openapi listOpsReceivables에 status 매개변수가 없다').toBeDefined();
    expect(status?.in).toBe('query');
    expect(status?.style).toBe('form');
    expect(status?.explode).toBe(false);
    expect(status?.schema?.type).toBe('array');
    expect(status?.schema?.items?.enum).toEqual(['OPEN', 'BILLED']);

    // 잘못된 limit·status·커서는 400 invalid-query다(계획 §3.2).
    expect(op.responses?.['400'], 'openapi listOpsReceivables에 400 응답이 없다').toBeDefined();

    // 정렬·커서 뜻을 설명에 적는다(계획 §3.2). 값은 정본에만 두고 여기서는 낱말만 본다.
    expect(op.description).toMatch(/nextCursor/);
    expect(op.description).toMatch(/(DESC|최신|내림차순)/);

    const page = (op.responses?.['200'] as { content: Record<string, { schema: { properties: Record<string, { type?: unknown }> } }> }).content['application/json'].schema;
    expect(page.properties['nextCursor']?.type).toEqual(['string', 'null']);
    expect(page.properties['items']).toBeDefined();
  });
});
