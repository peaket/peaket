// 분석 도우미 저장소의 계약 시험. 메모리 판(test/)과 PostgreSQL 판(test-int/)이 같은 것을 지난다(ADR-0669·0714).
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { QuestionInProgressError, type QuestionStore, type ReviewStore, type SettingsStore } from '../src/modules/analysis-assistant/domain/ports.js';
import type { Question } from '../src/modules/analysis-assistant/domain/question.js';

const NOW = Date.parse('2026-12-31T03:00:00Z');

export const question = (o: Partial<Question> = {}): Question => ({
  questionId: randomUUID(), conversationId: randomUUID(), askedBy: randomUUID(), askedAtMs: NOW, eventId: randomUUID(), text: '질문', status: 'RUNNING', step: 'UNDERSTANDING', isPilot: true, aiVersion: 'v1',
  answer: null, calculation: null, askBack: null, cannot: null, feedback: null, review: { expected: null, expectedAtMs: null, expectedBy: null, verdict: null, verdictAtMs: null, verdictBy: null }, finishedAtMs: null, ...o,
});
export const audit = { recordType: 'ANALYSIS_QUESTION_ASKED', recordId: randomUUID(), payload: {}, nowMs: NOW };
const notes = { calls: [], usedSqlWriter: false, sqlRewrites: 0, refusedSql: null, refusedReason: null, pickedByServer: false };
const sqlAnswer = { status: 'ANSWERED', answer: { conclusion: null } as never, calculation: { kind: 'SQL', sql: 'SELECT 1', compare: 'none', restated: '', columns: [] } } as const;

export interface StoresUnderTest {
  questions(): QuestionStore & ReviewStore;
  settings(): SettingsStore;
}

export function analysisStoresContract(stores: StoresUnderTest): void {
  it('계정마다 도는 질문은 하나다', async () => {
    const store = stores.questions();
    const q = question();
    await store.create(q, audit);
    await expect(store.create(question({ askedBy: q.askedBy }), audit)).rejects.toThrow(QuestionInProgressError);
    await store.cancel(q.questionId, NOW);
    await store.create(question({ askedBy: q.askedBy }), audit);
  });

  it('A-T30 ⑭ 멈춘 질문에 뒤늦게 온 답은 저장되지 않는다. 쓴 돈은 센다', async () => {
    const store = stores.questions();
    const q = question();
    await store.create(q, audit);
    expect([await store.cancel(q.questionId, NOW), await store.cancel(q.questionId, NOW)]).toEqual([true, false]);
    expect(await store.finish(q.questionId, sqlAnswer, notes, NOW)).toBe(false);
    const before = await store.spentSince(NOW);
    await store.addCost(q.questionId, { routerMicros: 5, sqlMicros: 7 });
    expect(await store.spentSince(NOW)).toEqual({ routerMicros: before.routerMicros + 5, sqlMicros: before.sqlMicros + 7 });
    expect(await store.get(q.questionId)).toMatchObject({ status: 'CANCELLED', answer: null });
  });

  it('A-T31 정답을 먼저 적지 않은 맞음·틀림은 DB도 받지 않고, 최근 스무 개의 틀림을 센다', async () => {
    const store = stores.questions();
    const by = randomUUID();
    const decide = async (verdict: 'CORRECT' | 'WRONG', minute: number, aiVersion = 'v-tally') => {
      const q = question({ aiVersion });
      await store.create(q, audit);
      await store.finish(q.questionId, sqlAnswer, notes, NOW);
      await expect(store.setVerdict(q.questionId, { verdict, by, nowMs: NOW }, audit)).rejects.toThrow();
      expect(await store.setExpected(q.questionId, { expected: '3', by, nowMs: NOW }, audit)).toBe(true);
      expect(await store.setExpected(q.questionId, { expected: '4', by, nowMs: NOW }, audit)).toBe(false);
      expect(await store.setVerdict(q.questionId, { verdict, by, nowMs: NOW + minute * 60_000 }, audit)).toBe(true);
    };
    for (let i = 0; i < 3; i += 1) await decide('WRONG', i);
    for (let i = 3; i < 21; i += 1) await decide('CORRECT', i);
    await decide('WRONG', 30, '다른 판');
    expect(await store.tally('v-tally')).toEqual({ checked: 21, correct: 18, recentWrong: 2 });
    expect((await store.listSqlAnswers(100)).every((q) => q.calculation?.kind === 'SQL')).toBe(true);
  });

  it('설정은 읽은 때와 판이 같을 때만 바뀐다', async () => {
    const settings = stores.settings();
    const before = await settings.get();
    const reviewer = randomUUID();
    expect(await settings.save({ ...before, reviewers: [reviewer] }, audit)).toBe(true);
    expect(await settings.save({ ...before, reviewers: [] }, audit)).toBe(false);
    expect(await settings.get()).toMatchObject({ version: before.version + 1, reviewers: [reviewer] });
  });
}
