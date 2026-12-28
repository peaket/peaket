// 검사기가 SQL을 만드는 법: 시험 기록 값은 매개변수로만 간다(docs/security/asvs/verification-tools.md 1.2.4).
import type pg from 'pg';
import { expect, it } from 'vitest';
import { parseRecords } from '../src/records.js';
import { runInvariantChecks } from '../src/run.js';

it('시험 기록의 글자는 SQL 문장에 들지 않고 JSON 매개변수로만 간다 [ASVS v5.0.0-1.2.4]', async () => {
  const evil = "x');DROP/**/TABLE/**/seat_sale;--";
  const queries: { text: string; values: unknown }[] = [];
  const check = {
    query: async (q: string | { text: string; values?: unknown }, values?: unknown) => {
      queries.push(typeof q === 'string' ? { text: q, values } : { text: q.text, values: q.values });
      return { rows: [{ n: 0, count: 0 }], rowCount: 0, fields: [] };
    },
  } as unknown as pg.ClientBase;
  const record = {
    kind: 'queue_entry', event_id: '0195f3a0-0000-7000-8000-00000000e001', account_ref: evil, request_id: 'r', result: 'ok', seq: 1, generation: 1,
    started_at: '2026-11-02T10:00:00+09:00', ended_at: '2026-11-02T10:00:01+09:00',
  };
  await runInvariantChecks({ check, sources: {}, records: parseRecords(JSON.stringify(record)) });
  expect(queries.filter((q) => q.text.includes(evil))).toEqual([]);
  expect(queries.filter((q) => JSON.stringify(q.values ?? '').includes(evil))).toHaveLength(1);
});

it('원본 읽기가 실패하면 되돌리기도 실패해도 처음 오류를 던진다', async () => {
  const check = { query: async () => ({ rows: [], rowCount: 0, fields: [] }) } as unknown as pg.ClientBase;
  const sent: string[] = [];
  const src = {
    query: async (q: string | { text: string }) => {
      const text = typeof q === 'string' ? q : q.text;
      sent.push(text);
      if (text.startsWith('SELECT to_regclass')) throw new Error('원본 연결이 끊겼다');
      if (text === 'ROLLBACK' || text === 'COMMIT') throw new Error('끝내기 실패');
      return { rows: [], rowCount: 0, fields: [] };
    },
  } as unknown as pg.ClientBase;
  await expect(runInvariantChecks({ check, sources: { purchase: src } })).rejects.toThrow('원본 연결이 끊겼다');
  expect(sent.at(-1)).toBe('ROLLBACK');
});
