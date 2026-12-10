// F-07-11 T2 보완: 신고를 ops-svc CS 처리함 건으로 보내는 HTTP sink의 계약 시험.
// 정본: docs/features/catalog-review.md 신고·통보, openapi CsCase, ops POST /internal/v1/cs-cases.
import { describe, expect, test } from 'vitest';
import { HttpReviewCaseSink } from '../src/modules/review/index.js';

const NOW = Date.parse('2026-12-02T10:00:00.000Z');

function fake(status = 202, body: unknown = { accepted: true }) {
  const calls: { path: string; body: string; headers: Record<string, string> }[] = [];
  const lines: Record<string, unknown>[] = [];
  const client = {
    request: async (input: { path: string; body?: string; headers?: Record<string, string> }) => {
      calls.push({ path: input.path, body: input.body ?? '', headers: input.headers ?? {} });
      return new Response(JSON.stringify(body), { status });
    },
  };
  return { calls, lines, sink: new HttpReviewCaseSink(client as never, 'internal-token', (line) => lines.push(line)) };
}

describe('F-07-11 신고 → CS 처리함 건 HTTP sink', () => {
  test('신고 ID·후기 ID·분류·접수 시각을 ops 내부 계약 모양으로 보낸다', async () => {
    const { calls, sink } = fake();
    await sink.request({ kind: 'CONTENT_REPORT', targetId: 'review-1', dueAtMs: NOW + 3 * 86_400_000, reportId: 'report-1', category: 'SPAM', createdAtMs: NOW });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.path).toBe('/internal/v1/cs-cases');
    expect(calls[0]!.headers['x-peaket-internal-token']).toBe('internal-token');
    expect(JSON.parse(calls[0]!.body)).toEqual({
      eventKey: 'review-report:report-1',
      kind: 'CONTENT_REPORT',
      sourceId: 'review-1',
      category: 'SPAM',
      createdAt: '2026-12-02T10:00:00.000Z',
      dueBaseAt: '2026-12-02T10:00:00.000Z',
    });
  });

  test('권리 침해 신고도 RIGHTS_REQUEST로 보낸다', async () => {
    const { calls, sink } = fake();
    await sink.request({ kind: 'RIGHTS_REQUEST', targetId: 'review-2', dueAtMs: NOW + 86_400_000, reportId: 'report-2', category: 'COPYRIGHT', createdAtMs: NOW });
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ kind: 'RIGHTS_REQUEST', sourceId: 'review-2', category: 'COPYRIGHT' });
  });

  test('ops가 답하지 않아도 신고 접수를 깨지 않고 경고 로그만 남긴다', async () => {
    const { lines, sink } = fake(503);
    await expect(sink.request({ kind: 'CONTENT_REPORT', targetId: 'review-3', dueAtMs: NOW, reportId: 'report-3', category: 'SPAM', createdAtMs: NOW })).resolves.toBeUndefined();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: 'review-case-request-failed', caseKind: 'CONTENT_REPORT', targetId: 'review-3' });
  });

  test('ops가 202 accepted:false로 답하면 건이 열리지 않은 것이므로 실패로 남긴다', async () => {
    const { lines, sink } = fake(202, { accepted: false });
    await expect(sink.request({ kind: 'CONTENT_REPORT', targetId: 'review-4', dueAtMs: NOW, reportId: 'report-4', category: 'SPAM', createdAtMs: NOW })).resolves.toBeUndefined();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: 'review-case-request-failed', caseKind: 'CONTENT_REPORT', targetId: 'review-4' });
  });
});
