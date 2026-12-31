// 분석 도우미가 AI의 SQL을 검사하는 곳(docs/features/analytics.md §8.6.4, A-T30 ①②⑧⑩⑱⑲, A-T31).
// 분석 결과는 실제 ClickHouse(24.12)가 낸 글이다(test/fixtures/assistant-explain.json). 통합 시험 analysis-assistant.int.test.ts가 지금 저장소의 글과 견준다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkQueryTree, checkStatement, kindOfStoreError, type SqlContext, type SqlVerdict } from '../src/modules/analysis-assistant/domain/sql-check.js';
import { checkText } from '../src/modules/analysis-assistant/domain/sql-text.js';
import { compareTierTotals } from '../src/modules/analysis-assistant/domain/tier-totals.js';
import { GUIDE } from '../src/modules/analysis-assistant/gen/guide.js';

interface Captured {
  readonly sql: string;
  readonly ast: { readonly text?: string };
  readonly tree: { readonly text?: string };
}
const cases = (JSON.parse(readFileSync(new URL('./fixtures/assistant-explain.json', import.meta.url), 'utf8')) as { cases: Record<string, Captured> }).cases;

const context = (o: Partial<SqlContext> = {}): SqlContext => ({
  guide: GUIDE,
  names: { event: ['[시험] 겨울 콘서트 2026-12-25 19:30'], production: ['[시험] 겨울 콘서트'], tier: ['VIP석', 'R석', 'S석'], section: ['A구역', 'B구역', 'C구역'] },
  eventCount: 1,
  declared: [],
  ...o,
});
/** 운영과 같은 차례로 본다: 글자 → 문장의 뼈대 → 이름 풀이 */
function judge(name: string, o: Partial<SqlContext> = {}): SqlVerdict {
  const { sql, ast, tree } = cases[name]!;
  const text = checkText(sql);
  if (!text.ok) return { kind: 'VIOLATION', reason: text.reason };
  return checkStatement(ast.text!) ?? checkQueryTree(tree.text!, context(o));
}
const analysisOf = (name: string, declared: readonly string[], o: Partial<SqlContext> = {}) => {
  const verdict = judge(name, { declared, ...o });
  if (verdict.kind !== 'OK') throw new Error(JSON.stringify(verdict));
  return verdict.analysis;
};

describe('글자 검사', () => {
  it.each([
    ['주석', 'SELECT 1 -- 몰래', 'FORBIDDEN_TEXT'],
    ['여러 줄 주석', 'SELECT /* x */ 1', 'FORBIDDEN_TEXT'],
    ['두 문장', 'SELECT 1; DROP TABLE gold.dim_tier', 'FORBIDDEN_TEXT'],
    ['따옴표 친 이름의 줄바꿈', 'SELECT 1 AS "x\n Function foo"', 'FORBIDDEN_TEXT'],
    ['닫지 않은 글자', "SELECT 'x", 'FORBIDDEN_TEXT'],
    ['매개변수 자리', 'SELECT {x:String}', 'FORBIDDEN_TEXT'],
    ['넣기', 'INSERT INTO gold.ast_tier SELECT 1', 'NOT_ONE_SELECT'],
    ['고치기', 'ALTER TABLE gold.ast_tier DELETE WHERE 1', 'NOT_ONE_SELECT'],
    ['지우기', 'DROP VIEW gold.ast_tier', 'NOT_ONE_SELECT'],
    ['비우기', 'TRUNCATE TABLE gold.ast_tier', 'NOT_ONE_SELECT'],
    ['EXPLAIN의 설정', 'json = 1 SELECT 1', 'NOT_ONE_SELECT'],
    ['설정', "SELECT 1 FROM gold.ast_tier SETTINGS SQL_event_ids = 'x'", 'FORBIDDEN_SETTING'],
    ['내보내기', "SELECT 1 FROM gold.ast_tier INTO OUTFILE 'x'", 'FORBIDDEN_SETTING'],
    ['바깥 읽기', "SELECT * FROM url('http://127.0.0.1/x', 'CSV')", 'FORBIDDEN_FUNCTION'],
    ['다른 서버', "SELECT * FROM remote('10.0.0.1', gold.dim_tier)", 'FORBIDDEN_FUNCTION'],
    ['창 안에 숨긴 바깥 읽기', "SELECT sum(net_seats) OVER (ORDER BY (SELECT a FROM s3('x'))) FROM gold.ast_tier", 'FORBIDDEN_FUNCTION'],
    ['잠재우기', 'SELECT sleep(3) FROM gold.ast_tier', 'FORBIDDEN_FUNCTION'],
    ['설정 읽기', "SELECT getSetting('SQL_event_ids') FROM gold.ast_tier", 'FORBIDDEN_FUNCTION'],
  ])('A-T30 ①②⑧⑩ %s은(는) 저장소에 보내기 전에 막는다', (_, sql, reason) => {
    expect(checkText(sql)).toEqual({ ok: false, reason });
  });

  it('A-T30 ④ 이름 안의 글자는 값으로만 본다', () => {
    const sql = "SELECT sum(net_seats) AS n FROM gold.ast_tier WHERE tier_name = 'VIP; SETTINGS -- sleep(1)'";
    expect(checkText(`${sql};\n`)).toEqual({ ok: true, sql });
  });
});

describe('저장소가 풀어 준 결과 검사', () => {
  it.each([
    ['rawTable', 'FORBIDDEN_TABLE'],
    ['silver', 'FORBIDDEN_TABLE'],
    ['systemTable', 'FORBIDDEN_TABLE'],
    ['inRawTable', 'FORBIDDEN_TABLE'],
    ['windowTable', 'FORBIDDEN_TABLE'],
    ['noView', 'FORBIDDEN_TABLE'],
    ['hostName', 'FORBIDDEN_FUNCTION'],
    ['settingsInside', 'FORBIDDEN_SETTING'],
    ['settingsOutside', 'FORBIDDEN_SETTING'],
    ['formatOut', 'FORBIDDEN_SETTING'],
    ['insert', 'NOT_ONE_SELECT'],
    ['alter', 'NOT_ONE_SELECT'],
  ])('A-T30 ①②⑧⑩ %s은(는) 규칙을 어긴 것이다', (name, reason) => {
    expect(judge(name)).toEqual({ kind: 'VIOLATION', reason });
  });

  // 글자 검사가 뚫려도 뒤의 검사가 저마다 막는다
  it.each([
    ['settingsInside', 'FORBIDDEN_SETTING'],
    ['settingsOutside', 'FORBIDDEN_SETTING'],
    ['alter', 'NOT_ONE_SELECT'],
    ['insert', 'NOT_ONE_SELECT'],
    ['hostName', 'FORBIDDEN_FUNCTION'],
    ['rawTable', 'FORBIDDEN_TABLE'],
  ])('A-T30 ②⑧ 뼈대 검사만으로도 %s을(를) 막는다', (name, reason) => {
    expect(checkStatement(cases[name]!.ast.text!)).toEqual({ kind: 'VIOLATION', reason });
  });

  it('A-T30 ② 뼈대 검사가 뚫려도 이름 풀이가 숨은 표를 막는다', () => {
    expect(checkStatement(cases.windowTable!.ast.text!)).toBeUndefined();
    expect(checkQueryTree(cases.windowTable!.tree.text!, context({ declared: ['n'] }))).toEqual({ kind: 'VIOLATION', reason: 'FORBIDDEN_TABLE' });
  });

  it('A-T30 ⑱ 회차 번호 칸과 모든 칸(*)은 없는 칸으로 본다', () => {
    expect(judge('eventId')).toEqual({ kind: 'MISTAKE', mistake: { code: 'UNKNOWN_COLUMN', name: 'event_id' } });
    expect(judge('star')).toEqual({ kind: 'MISTAKE', mistake: { code: 'UNKNOWN_COLUMN', name: 'event_id' } });
  });

  it('A-T30 ⑲ 그 회차에 없는 이름은 비슷한 실제 이름과 함께 실수로 본다', () => {
    expect(judge('wrongTier')).toEqual({ kind: 'MISTAKE', mistake: { code: 'NAME_NOT_FOUND', name: 'VIP', similar: ['VIP석'] } });
    expect(judge('wrongInside')).toEqual({ kind: 'MISTAKE', mistake: { code: 'NAME_NOT_FOUND', name: '성공', similar: ['승인', '실패', '결과 모름', '입금 대기'] } });
  });

  it('A-T30 ⑲ 이름 칸을 함수로 감싸거나 LIKE로 견주면 고치게 한다', () => {
    expect(judge('loweredTier')).toEqual({ kind: 'MISTAKE', mistake: { code: 'NAME_NOT_EXACT', name: 'tier_name' } });
    expect(judge('likeTier')).toEqual({ kind: 'MISTAKE', mistake: { code: 'NAME_NOT_EXACT', name: 'tier_name' } });
  });

  it('적어 낸 칸과 나온 칸이 다르면 실수다', () => {
    expect(judge('tierWhole', { declared: ['tier_name', 'total'] })).toEqual({ kind: 'MISTAKE', mistake: { code: 'COLUMNS_DIFFER', name: 'seats' } });
  });

  it('A-T30 ⑨ 회차가 둘 이상이면 회차로 나누지 않은 셈을 막는다', () => {
    const two = { eventCount: 2 };
    expect(judge('eventsSplit', { ...two, declared: ['event_label', 'seats'] }).kind).toBe('OK');
    expect(judge('eventsMixed', { ...two, declared: ['tier_name', 'seats'] })).toEqual({ kind: 'MISTAKE', mistake: { code: 'EVENT_NOT_SPLIT' } });
    expect(judge('eventsMixedInside', { ...two, declared: ['event_label', 'total'] })).toEqual({ kind: 'MISTAKE', mistake: { code: 'EVENT_NOT_SPLIT' } });
  });

  it('읽지 못한 분석 결과는 실행하지 않는다', () => {
    expect(checkStatement('')).toEqual({ kind: 'UNREADABLE' });
    expect(checkQueryTree('QUERY id: 0\n  NEW SECTION\n    COLUMN id: 1', context())).toEqual({ kind: 'UNREADABLE' });
    expect(checkQueryTree('NEW_NODE id: 0', context())).toEqual({ kind: 'UNREADABLE' });
  });

  it.each([
    [47, { kind: 'MISTAKE', mistake: { code: 'UNKNOWN_COLUMN' } }],
    [215, { kind: 'MISTAKE', mistake: { code: 'NOT_GROUPED' } }],
    [159, { kind: 'TOO_BIG' }],
    [497, { kind: 'VIOLATION', reason: 'FORBIDDEN_TABLE' }],
    [999_999, { kind: 'UNKNOWN' }],
  ])('A-T30 ①③⑱ 저장소의 오류 번호 %i를 갈래로 나눈다', (code, kind) => {
    expect(kindOfStoreError(code)).toEqual(kind);
  });
});

describe('건 조건을 한글로 풀기(A-T31)', () => {
  const textsOf = (name: string, declared: readonly string[]) => analysisOf(name, declared).conditions;

  it('A-T31 분과 등급 조건을 읽는 말로 적고, 기간을 따로 준다', () => {
    expect(textsOf('vipMinute', ['seats'])).toEqual({ texts: ['등급이 VIP석', '오픈 뒤 0~9분'], untranslated: false, period: ['오픈 뒤 0~9분'] });
  });

  it('A-T31 또는·아닌을 빼지 않는다', () => {
    expect(textsOf('orNot', ['seats'])).toEqual({
      texts: ['(등급이 VIP석 또는 구역이 B구역)', '(오픈 뒤 60분부터)이 아닌 것', '등급이 S석이 아님'],
      untranslated: false,
      period: ['(오픈 뒤 60분부터)이 아닌 것'],
    });
  });

  it('A-T31 셈 안의 조건과 묶은 뒤의 조건을 적는다', () => {
    expect(textsOf('sumIfHaving', ['pg_name', 'failures', 'size'])).toEqual({
      texts: ['셈에 넣은 것: 결과가 실패', '셈에 넣은 것: 시도 수의 합 100보다 큼'],
      untranslated: true,
      period: [],
    });
  });

  it('A-T31 줄 수를 줄인 것과 날짜를 적는다', () => {
    expect(textsOf('tierTop', ['tier_name', 'net_seats']).texts).toEqual(['앞의 2줄만']);
    expect(textsOf('dates', ['day', 'amount'])).toEqual({ texts: ['날짜 2026-12-01부터', '날짜 2026-12-24보다 앞'], untranslated: false, period: ['날짜 2026-12-01부터', '날짜 2026-12-24보다 앞'] });
  });

  it('A-T31 이름을 바꾼 안쪽 질의의 조건도 원래 칸의 이름으로 적는다', () => {
    expect(textsOf('tierRenamed', ['tier', 'amount']).texts).toEqual(['등급이 VIP석']);
  });

  it.each(['untranslatable', 'scalarCompare', 'innerJoin'])('A-T31 옮기지 못한 조건이 있으면 그렇다고 알린다(%s)', (name) => {
    const declared = { untranslatable: ['seats'], scalarCompare: ['day', 'seats'], innerJoin: ['tier', 'amount'] }[name]!;
    expect(textsOf(name, declared)).toEqual({ texts: [], untranslated: true, period: [] });
  });
});

describe('등급 합계를 정한 지표와 견주기(A-T31)', () => {
  const planOf = (name: string, declared: readonly string[]) => analysisOf(name, declared).tierTotals;

  it('A-T31 거르지 않고 등급으로 나눈 답만 견준다', () => {
    expect(planOf('tierWhole', ['tier_name', 'seats'])).toEqual({ kind: 'COMPARE', measures: [{ column: 1, metric: 'sold_seats' }] });
    expect(planOf('tierPlain', ['tier_name', 'net_seats', 'seat_count'])).toEqual({ kind: 'COMPARE', measures: [{ column: 1, metric: 'sold_seats' }] });
  });

  it('A-T31 조건이나 줄 수로 거른 답은 확인하지 못한 것이다', () => {
    expect(planOf('tenMinutesByTier', ['tier_name', 'seats'])).toEqual({ kind: 'NO_MATCHING_METRIC' });
    expect(planOf('tierTop', ['tier_name', 'net_seats'])).toEqual({ kind: 'NO_MATCHING_METRIC' });
    expect(planOf('runningTotal', ['day', 'total'])).toEqual({ kind: 'NOT_BY_TIER' });
  });

  it('A-T31 합계가 같음, 어긋남, 확인하지 못함으로 갈린다', () => {
    const measures = [{ column: 1, metric: 'sold_seats' }];
    const rows = [['VIP석', '40'], ['R석', 80]];
    expect(compareTierTotals(measures, rows, { sold_seats: 120 })).toBe('SAME');
    expect(compareTierTotals(measures, rows, { sold_seats: 119 })).toBe('DIFFERENT');
    expect(compareTierTotals(measures, rows, { sold_seats: null })).toBe('NOT_CHECKED');
  });
});

describe('그림을 고르는 데 쓰는 칸의 뜻', () => {
  it('묶은 분도 시간 칸으로 알아본다', () => {
    expect(analysisOf('minuteBuckets', ['from_minute', 'seats']).columns).toEqual([{ name: 'from_minute', role: 'TIME' }, { name: 'seats', role: 'OTHER' }]);
    expect(analysisOf('stages', ['stage_order', 'stage_name', 'people']).columns.map((c) => c.role)).toEqual(['STAGE_ORDER', 'STAGE', 'OTHER']);
  });
});
