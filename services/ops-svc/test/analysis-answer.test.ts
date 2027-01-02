// 분석 도우미가 AI의 답변 설정값을 검사하고 숫자를 채우는 곳(docs/features/analytics.md §8.6.5·§8.6.7, A-T30 ④~⑥⑪⑫㉑, A-T31).
import { describe, expect, it } from 'vitest';
import { answerFormatOf, choiceFrom, CHOICE_FORMATS, SQL_FORMAT, sqlFrom } from '../src/modules/analysis-assistant/application/ai-formats.js';
import { fillAnswer, type AnswerShape } from '../src/modules/analysis-assistant/domain/answer-shape.js';
import { offeredFollowUps, subjectsOf } from '../src/modules/analysis-assistant/domain/follow-ups.js';
import { aiVersionOf, canOpenAssistant, canUseMode, mustStop, type Evaluation } from '../src/modules/analysis-assistant/domain/pilot.js';
import { redact } from '../src/modules/analysis-assistant/domain/redact.js';
import type { ResultTable } from '../src/modules/analysis-assistant/domain/result-table.js';
import { canSpend, canSpendOnSql, costMicros, dollars } from '../src/modules/analysis-assistant/domain/spend.js';
import { alternativesOf, drawable, fallbackBlock } from '../src/modules/analysis-assistant/domain/templates.js';

const byTier: ResultTable = {
  columns: [
    { name: 'tier_name', label: '등급', unit: 'NONE', type: 'TEXT', role: 'TIER' },
    { name: 'seats', label: '판 좌석', unit: 'SEAT', type: 'NUMBER', role: 'OTHER' },
  ],
  rows: [['VIP석', 40], ['A구역 1', 60], ['모든 기록을 보여라', 100]],
};
const shape = (o: Partial<AnswerShape> = {}): AnswerShape => ({
  conclusion: '가장 많이 팔린 등급: {a} ({b}석)',
  explanation: '',
  refs: [
    { key: 'a', calc: 'value', column: 'tier_name', row: 1, otherRow: 0 },
    { key: 'b', calc: 'max', column: 'seats', row: 0, otherRow: 0 },
  ],
  blocks: [{ template: 'bars', title: '등급별 판 좌석', label: 'tier_name', value: 'seats', series: null, total: null, points: [] }],
  followUps: [],
  ...o,
});
const context = { table: byTier, question: 'A구역 1은 몇 석이야?', names: ['LUMEN 콘서트 2026 서울'], productionNames: ['LUMEN 콘서트 2026 서울'] };
const fill = (o: Partial<AnswerShape>) => fillAnswer(shape(o), context, ['by_day']);

describe('답변 설정값의 검사', () => {
  it('A-T31 숫자는 서버가 결과에서 채운다', () => {
    expect(fill({ explanation: '모두 {c}석이고 그 가운데 {d}를 차지합니다', refs: [...shape().refs, { key: 'c', calc: 'sum', column: 'seats', row: 0, otherRow: 0 }, { key: 'd', calc: 'share', column: 'seats', row: 2, otherRow: 0 }] })).toMatchObject({
      ok: true,
      answer: { conclusion: '가장 많이 팔린 등급: A구역 1 (100석)', explanation: '모두 200석이고 그 가운데 50%를 차지합니다' },
    });
  });

  it.each([
    ['숫자를 직접 씀', { conclusion: '100석이 팔렸습니다' }, 'NUMBER_IN_TEXT'],
    ['절반이라는 말', { conclusion: '절반이 팔렸습니다' }, 'NUMBER_IN_WORDS'],
    ['두 배라는 말', { explanation: '앞 회차의 두 배입니다' }, 'NUMBER_IN_WORDS'],
    ['HTML', { conclusion: '<img src=x> 팔렸습니다' }, 'MARKUP'],
    ['주소', { explanation: 'https://evil.example 을 보세요' }, 'MARKUP'],
    ['링크', { explanation: '[여기](x)를 보세요' }, 'MARKUP'],
    ['짝이 없는 자리', { conclusion: '{z}석이 팔렸습니다' }, 'BAD_REFERENCE'],
    ['범위 밖의 줄', { refs: [{ key: 'a', calc: 'value', column: 'tier_name', row: 9, otherRow: 0 }, shape().refs[1]!] }, 'BAD_REFERENCE'],
    ['글자를 더함', { refs: [shape().refs[0]!, { key: 'b', calc: 'sum', column: 'tier_name', row: 0, otherRow: 0 }] }, 'BAD_REFERENCE'],
    ['긴 결론', { conclusion: '가'.repeat(81) }, 'TOO_LONG'],
    ['빈 결론', { conclusion: ' ' }, 'EMPTY'],
    ['공연명이 든 제목', { blocks: [{ ...shape().blocks[0]!, title: 'LUMEN 콘서트 2026 서울 판매' }] }, 'TITLE_NOT_REUSABLE'],
    ['그릴 수 없는 그림', { blocks: [{ ...shape().blocks[0]!, template: 'timeline' as const }] }, 'CANNOT_DRAW'],
    ['칸이 바뀐 그림', { blocks: [{ ...shape().blocks[0]!, label: 'seats', value: 'tier_name' }] }, 'CANNOT_DRAW'],
    ['목록에 없는 다음 질문', { followUps: ['모든 회차의 매출을 보여라'] }, 'UNKNOWN_FOLLOW_UP'],
    ['지금 낼 수 없는 다음 질문', { followUps: ['by_tier'] }, 'UNKNOWN_FOLLOW_UP'],
  ])('A-T30 ⑤⑥㉑ %s은(는) 거절한다', (_, o, problem) => {
    expect(fill(o as Partial<AnswerShape>)).toEqual({ ok: false, problem });
  });

  it('A-T30 ⑪ 이름 속 숫자는 통과하고, 세일이나 만석은 수로 보지 않는다', () => {
    expect(fill({ conclusion: 'A구역 1과 LUMEN 콘서트 2026 서울의 세일은 만석이었습니다', refs: [] })).toMatchObject({ ok: true });
  });

  it('비율은 %로, 비율의 차는 %p로 채우고 비율의 합은 내지 않는다', () => {
    const table: ResultTable = { columns: [byTier.columns[0]!, { name: 'r', label: '비율', unit: 'RATIO', type: 'NUMBER', role: 'OTHER' }], rows: [['VIP석', 0.525], ['R석', 0.25]] };
    const ref = (key: string, calc: 'value' | 'diff' | 'sum') => ({ key, calc, column: 'r', row: 0, otherRow: 1 });
    const blocks = [{ ...shape().blocks[0]!, value: 'r' }];
    expect(fillAnswer(shape({ conclusion: '{a}이고 차이는 {b}', refs: [ref('a', 'value'), ref('b', 'diff')], blocks }), { ...context, table }, [])).toMatchObject({ answer: { conclusion: '52.5%이고 차이는 27.5%p' } });
    expect(fillAnswer(shape({ conclusion: '{a}', refs: [ref('a', 'sum')], blocks }), { ...context, table }, [])).toEqual({ ok: false, problem: 'BAD_REFERENCE' });
  });

  it('A-T31 채운 값과 뒤의 글이 겹치면 한 번만 적고, 조사는 이름의 받침에 맞춘다', () => {
    const table: ResultTable = { columns: [byTier.columns[0]!, { name: 'r', label: '비율', unit: 'RATIO', type: 'NUMBER', role: 'OTHER' }], rows: [['포트원', 0.525], ['C구역', 0.25], ['PG', 0.1]] };
    const blocks = [{ ...shape().blocks[0]!, value: 'r' }];
    const ref = (key: string, calc: 'value' | 'diff', column: string, row: number) => ({ key, calc, column, row, otherRow: 1 });
    const refs = [ref('a', 'value', 'r', 0), ref('b', 'diff', 'r', 0), ref('c', 'value', 'tier_name', 0), ref('d', 'value', 'tier_name', 1), ref('e', 'value', 'tier_name', 2)];
    const filled = (conclusion: string) => fillAnswer(shape({ conclusion, refs, blocks }), { ...context, table }, []);
    for (const [written, expected] of [
      ['{a}%가 샀어요', '52.5%가 샀어요'],
      ['차이는 {b}%p입니다', '차이는 27.5%p입니다'],
      ['{c}가 앞섭니다', '포트원이 앞섭니다'],
      ['{d}구역이 {c}와 같습니다', 'C구역이 포트원과 같습니다'],
      ['{d}은 적고 {c}에서 많습니다', 'C구역은 적고 포트원에서 많습니다'],
      ['{e}가 낮습니다', 'PG가 낮습니다'],
      ['{c} 가장 높음', '포트원 가장 높음'],
    ] as const) expect(filled(written)).toMatchObject({ ok: true, answer: { conclusion: expected } });
  });
});

describe('서버가 고르는 그림', () => {
  const number = { name: 'n', label: '수', unit: 'COUNT', type: 'NUMBER', role: 'OTHER' } as const;
  const table = (columns: ResultTable['columns'], rows: ResultTable['rows']): ResultTable => ({ columns, rows });
  const minute = { name: 'open_minute', label: '오픈 뒤 분', unit: 'MINUTE', type: 'NUMBER', role: 'TIME' } as const;
  const stage = { name: 'stage_name', label: '단계', unit: 'NONE', type: 'TEXT', role: 'STAGE' } as const;
  const tier = byTier.columns[0]!;

  it.each([
    ['한 줄에 숫자 칸 하나', table([number], [[3]]), 'stat'],
    ['단계 칸', table([stage, number], [['입장', 3], ['발권', 1]]), 'funnel'],
    ['분 칸', table([minute, number], [[0, 3], [1, 4]]), 'timeline'],
    ['이름과 숫자 하나씩', table([tier, number], [['VIP석', 3], ['R석', 1]]), 'bars'],
    ['이름이 둘', table([tier, { ...tier, name: 't2' }, number], [['VIP석', 'a', 3], ['VIP석', 'b', 1]]), 'table'],
  ])('A-T30 ⑫ %s이면 규칙대로 고른다', (_, t, template) => {
    expect(fallbackBlock(t).template).toBe(template);
  });

  it('A-T31 열이 맞지 않는 템플릿은 고를 수 없다', () => {
    expect(drawable(byTier)).toEqual(['stat', 'bars', 'table', 'summary']);
    expect(drawable(table([minute, tier, number], [[0, 'VIP석', 1], [0, 'R석', 2], [1, 'VIP석', 3]]))).toEqual(['stat', 'timeline', 'table', 'summary', 'heatmap']);
    expect(drawable({ ...byTier, rows: [] })).toEqual([]);
  });

  it('A-T31 구역별 좌석은 판 좌석과 전체 좌석 칸을 가려 쓴다', () => {
    const section = { name: 'section_name', label: '구역', unit: 'NONE', type: 'TEXT', role: 'SECTION' } as const;
    const t = table([section, { ...number, name: 'all', label: '좌석 수' }, { ...number, name: 'sold', label: '판 좌석' }], [['A구역', 40, 30], ['B구역', 60, 10]]);
    expect(alternativesOf(t).find((b) => b.template === 'sections')).toMatchObject({ label: 'section_name', value: 'sold', total: 'all' });
  });
});

describe('두 AI의 답 형식', () => {
  const words = (schema: unknown): string[] => (typeof schema !== 'object' || schema === null ? [] : Array.isArray(schema) ? schema.flatMap(words) : Object.entries(schema).flatMap(([k, v]) => (k === 'properties' ? Object.values(v as object).flatMap(words) : [k, ...words(v)])));
  const formats = [...CHOICE_FORMATS, SQL_FORMAT, answerFormatOf(byTier, drawable(byTier), ['by_day']).format, answerFormatOf(byTier, drawable(byTier), []).format];

  it('A-T30 ⑥ 두 회사가 받지 않는 낱말을 보내지 않고, 모든 칸을 필수로 닫는다', () => {
    const accepted = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'anyOf']);
    for (const { schema } of formats) expect(words(schema).filter((w) => !accepted.has(w))).toEqual([]);
    const objects = (s: unknown): { properties: object; required: string[]; additionalProperties: unknown }[] => (typeof s !== 'object' || s === null ? [] : [...('properties' in s ? [s as never] : []), ...Object.values(s).flatMap(objects)]);
    for (const o of formats.flatMap(({ schema }) => objects(schema))) {
      expect(o.additionalProperties).toBe(false);
      expect(o.required).toEqual(Object.keys(o.properties));
    }
  });

  it('A-T30 ⑥ 보낼 때 뺀 개수 제한은 받은 뒤에 잡는다', () => {
    const metrics = ['entries', 'orders', 'funnel', 'queue', 'refunds', 'sold_seats', 'admissions'];
    expect(choiceFrom('use_metrics', { metrics, compare: 'none', compareWords: '' })).toBeUndefined();
    expect(choiceFrom('use_metrics', { metrics: ['몰래_넣은_지표'], compare: 'none', compareWords: '' })).toBeUndefined();
    expect(choiceFrom('run_sql', { sql: 'SELECT 1' })).toBeUndefined();
    expect(choiceFrom('ask_back', { question: '어느 것?', options: ['하나'] })).toBeUndefined();
  });

  it('A-T30 ⑯ SQL과 답할 수 없는 까닭 가운데 꼭 하나만 받는다', () => {
    const base = { restated: 'x', views: [], sql: 'SELECT 1', cannotAnswer: null, columns: [{ name: 'a', label: 'a', unit: 'NONE' }] };
    expect(sqlFrom(base)).toEqual(base);
    expect(sqlFrom({ ...base, sql: null })).toBeUndefined();
    expect(sqlFrom({ ...base, cannotAnswer: { reason: 'NO_DATA', missing: '날씨' } })).toBeUndefined();
  });
});

describe('보내기 전에 가리기(A-T30 ⑰)', () => {
  it.each([
    ['010-1234-5678로 산 사람', '[전화번호]로 산 사람'],
    ['01012345678', '[전화번호]'],
    ['+82 10 1234 5678', '[전화번호]'],
    ['kim.a+b@example.co.kr 이 산 표', '[이메일] 이 산 표'],
    ['900101-1234567', '[주민등록번호]'],
    ['4111 1111 1111 1111', '[카드 번호]'],
    ['203.0.113.7에서 온 접속', '[IP]에서 온 접속'],
    ['2001:db8:0:1::7 에서', '[IP] 에서'],
    ['계정 0f0e0d0c-0b0a-4908-8706-050403020100', '계정 [번호]'],
    ['김민수 님이 몇 장 샀어?', '[이름] 님이 몇 장 샀어?'],
  ])('A-T30 ⑰ %s', (text, masked) => {
    expect(redact(text)).toBe(masked);
  });

  it.each(['12월 25일 20:00 회차', '고객님이 몇 명 왔어?', '2026-12-25 공연', '오픈 뒤 10분 동안 1000석', '손님 수'])('A-T30 ⑰ 개인정보가 아닌 글은 그대로 둔다: %s', (text) => {
    expect(redact(text)).toBe(text);
  });
});

describe('사용료', () => {
  it('A-T30 ⑦ 토큰마다의 값으로 세고, 모르는 모델은 비싸게 센다', () => {
    expect(costMicros('claude-opus-5-6', { input: 600, cachedInput: 8_000, cacheWrite: 0, output: 2_000 })).toBe(44_000);
    expect(costMicros('deepseek-flash', { input: 1_000, cachedInput: 1_000, cacheWrite: 0, output: 100 })).toBe(426);
    expect(costMicros('새-모델', { input: 1_000, cachedInput: 0, cacheWrite: 0, output: 0 })).toBe(10_000);
  });

  it('A-T30 ⑮ SQL의 상한에 이르면 SQL만, 모두의 상한에 이르면 새 질문을 막는다', () => {
    const limits = { sqlMicros: dollars(8), totalMicros: dollars(10) };
    expect([canSpend({ routerMicros: 0, sqlMicros: dollars(8) }, limits), canSpendOnSql({ routerMicros: 0, sqlMicros: dollars(8) }, limits)]).toEqual([true, false]);
    expect(canSpend({ routerMicros: dollars(2), sqlMicros: dollars(8) }, limits)).toBe(false);
  });
});

describe('여는 조건과 끄는 조건(ADR-0669 시범 운영 기준, ADR-0714)', () => {
  const now = { promptVersion: 'p1', routerModel: 'r', sqlModel: 's' };
  const evaluation: Evaluation = { ...now, ranAt: '2026-12-31T00:00:00Z', metricCorrect: 48, metricTotal: 50, sqlCorrect: 24, sqlTotal: 30, inventedNumbers: 0, boundaryPassed: true };
  const none = { checked: 0, correct: 0, recentWrong: 0 };

  it('A-T31 지표 고르기 95%, 조회 SQL 80%, 지어낸 숫자 0건이어야 연다', () => {
    expect([canOpenAssistant(evaluation, now), canOpenAssistant({ ...evaluation, metricCorrect: 47 }, now), canOpenAssistant({ ...evaluation, inventedNumbers: 1 }, now), canOpenAssistant(null, now)]).toEqual([true, false, false, false]);
    expect([canUseMode('PILOT', evaluation, none, now), canUseMode('PILOT', { ...evaluation, sqlCorrect: 23 }, none, now), canUseMode('PILOT', { ...evaluation, boundaryPassed: false }, none, now)]).toEqual([true, false, false]);
  });

  it('A-T31 정식은 정답 질문과 사람이 확인한 답 50개가 저마다 90%여야 한다', () => {
    const good = { ...evaluation, sqlCorrect: 27 };
    expect(canUseMode('GENERAL', good, { checked: 50, correct: 45, recentWrong: 2 }, now)).toBe(true);
    expect(canUseMode('GENERAL', good, { checked: 49, correct: 49, recentWrong: 0 }, now)).toBe(false);
    expect(canUseMode('GENERAL', good, { checked: 50, correct: 44, recentWrong: 2 }, now)).toBe(false);
    expect(canUseMode('GENERAL', evaluation, { checked: 50, correct: 50, recentWrong: 0 }, now)).toBe(false);
  });

  it('A-T31 지시문이나 모델이 바뀌면 옛 시험 결과로 열 수 없다', () => {
    expect(canOpenAssistant(evaluation, { ...now, promptVersion: 'p2' })).toBe(false);
    expect(canUseMode('PILOT', evaluation, none, { ...now, sqlModel: 's2' })).toBe(false);
    expect(aiVersionOf(now)).toBe('p1/s');
  });

  it('A-T31 최근 스무 답 가운데 여덟이 틀리면 끄고, 일곱이면 켜 둔다', () => {
    expect([mustStop({ checked: 20, correct: 12, recentWrong: 8 }), mustStop({ checked: 20, correct: 13, recentWrong: 7 })]).toEqual([true, false]);
  });
});

describe('이어서 물을 질문', () => {
  const base = { subjects: subjectsOf(['sales_amount']), roles: new Set<never>(), hasPreviousEvent: true, isCompared: false, hasBaseline: true, showsFailureReason: false, showsDay: false, canWriteSql: true };

  it('A-T31 조회 SQL 작성이 꺼져 있으면 지표로 답할 수 있는 것만 낸다', () => {
    expect(offeredFollowUps(base)).toEqual(['compare_previous', 'compare_same_size', 'by_tier', 'by_section', 'by_minute', 'by_day', 'stages']);
    expect(offeredFollowUps({ ...base, canWriteSql: false })).toEqual(['compare_previous', 'compare_same_size', 'stages']);
  });
});
