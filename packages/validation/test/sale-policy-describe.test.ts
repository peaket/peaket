// 판매 정책 규칙을 문장으로 바꾸는 함수의 시험(SCR-048, d5 §6.7 문법 1판).
import { describe, expect, it } from 'vitest';
import { describeSalePolicyRule, readSalePolicyRule, type SalePolicyNaming } from '../src/sale-policy/index';

const ROUND = '0195a1b2-0000-7000-8000-00000000000a';
const naming: SalePolicyNaming = {
  round: (id) => (id === ROUND ? '토요일' : '모르는 회차'),
  grade: (id) => ({ g1: 'R석', g2: 'S석' })[id] ?? '모르는 등급',
  list: (key) => (key === 'fan-club' ? "'루멘 팬클럽' 명단" : '모르는 명단'),
  time: (iso) => iso.slice(5, 16),
};
const textOf = (raw: unknown) => {
  const rule = readSalePolicyRule(raw);
  return rule && describeSalePolicyRule(rule, naming);
};
const LISTED = { fact: 'buyer.lists', has: 'fan-club' };
const R_GRADE = { fact: 'grade', eq: 'g1' };
const whenText = (condition: unknown) => textOf({ version: 1, name: '조건', rounds: 'ALL', rule: { if: condition, then: { allow: true } } })?.sentences[0];

describe('SCR-048 판매 정책 규칙을 문장으로 적기', () => {
  it('SCR-048 선예매 규칙은 기간·명단·한도와 그 밖의 결과를 모두 적는다', () => {
    const rule = { version: 1, name: '팬클럽 선예매', rounds: [ROUND.toUpperCase()], during: { from: '2026-10-13T20:00:00+09:00', to: '2026-10-13T22:00:00+09:00' }, rule: { if: LISTED, then: { limitPerPerson: 2 }, else: { deny: 'PRESALE_ONLY' } } };
    expect(textOf(rule)).toEqual({
      name: '팬클럽 선예매',
      rounds: '토요일',
      period: '10-13T20:00부터 10-13T22:00 전까지',
      sentences: ["'루멘 팬클럽' 명단에 있는 경우 한 사람이 2매까지 살 수 있습니다", '그 밖에는 살 수 없습니다(선예매 대상만 사는 기간)'],
    });
  });

  it('SCR-048 기간·조건이 없는 규칙과 else가 없는 규칙을 그대로 적는다', () => {
    expect(textOf({ version: 1, name: '일반', rounds: 'ALL', rule: { then: { limitPerPerson: 4 } } })).toEqual({ name: '일반', rounds: '모든 회차', period: '기간 제한 없음', sentences: ['한 사람이 4매까지 살 수 있습니다'] });
    expect(textOf({ version: 1, name: '등급', rounds: 'ALL', during: { from: '2026-10-13T20:00:00+09:00' }, rule: { if: R_GRADE, then: { deny: 'GRADE_NOT_ON_SALE' } } })).toMatchObject({
      period: '10-13T20:00부터 계속',
      sentences: ['R석 등급인 경우 살 수 없습니다(지금 팔지 않는 등급)', '그 밖에는 이 규칙을 적용하지 않습니다'],
    });
  });

  it.each([
    [{ all: [LISTED, { fact: 'grade', in: ['g1', 'g2'] }] }, "'루멘 팬클럽' 명단에 있고 R석·S석 가운데 한 등급인 경우"],
    [{ any: [{ all: [LISTED, R_GRADE] }, { fact: 'round', eq: ROUND }] }, "('루멘 팬클럽' 명단에 있고 R석 등급이거나) 토요일 회차인 경우"],
    [{ not: { all: [LISTED, R_GRADE] } }, "'루멘 팬클럽' 명단에 없거나 R석 등급이 아닌 경우"],
    [{ not: { any: [{ fact: 'round', in: [ROUND] }, { fact: 'quantity', gte: 3 }] } }, '토요일 회차가 아니고 한 번에 사는 수가 2매 이하인 경우'],
    [{ not: { fact: 'quantity', lte: 2 } }, '한 번에 사는 수가 3매 이상인 경우'],
    [{ not: { fact: 'quantity', eq: 2 } }, '한 번에 사는 수가 2매보다 적거나 많은 경우'],
  ])('SCR-048 여러 조건과 아님을 뜻이 바뀌지 않게 적는다 %#', (condition, expected) => {
    expect(whenText(condition)).toBe(`${expected} 살 수 있습니다`);
  });

  it('SCR-048 공제율은 날짜 구간마다 한 문장으로 적는다', () => {
    const band = (gte: number, lte: number, rate: number) => ({ daysLeft: { gte, lte }, rate });
    expect(textOf({ version: 1, name: '취소', rounds: 'ALL', refundFee: [band(7, 9, 10), band(1, 1, 30), band(0, 0, 90)] })).toEqual({
      name: '취소',
      rounds: '모든 회차',
      period: null,
      sentences: ['공연 7~9일 전에 취소하면 10%를 공제합니다', '공연 1일 전에 취소하면 30%를 공제합니다', '공연 당일에 취소하면 90%를 공제합니다', '적지 않은 날짜에는 기본 공제율을 씁니다'],
    });
    expect(textOf({ version: 1, name: '취소', rounds: 'ALL', refundFee: [band(0, 2, 30)] })?.sentences[0]).toBe('공연 당일~2일 전에 취소하면 30%를 공제합니다');
  });

  it.each([
    ['모르는 판', { version: 2, name: '새 판', rounds: 'ALL', rule: { then: { allow: true } } }],
    ['모르는 칸', { version: 1, name: '새 칸', rounds: 'ALL', rule: { then: { allow: true } }, extra: 1 }],
    ['모르는 사실', { version: 1, name: '새 사실', rounds: 'ALL', rule: { if: { fact: 'buyer.age', gte: 9 }, then: { allow: true } } }],
    ['연산자 둘', { version: 1, name: '둘', rounds: 'ALL', rule: { if: { fact: 'quantity', gte: 1, lte: 2 }, then: { allow: true } } }],
    ['종류 둘', { version: 1, name: '둘', rounds: 'ALL', rule: { then: { allow: true } }, refundFee: [{ daysLeft: { gte: 1, lte: 1 }, rate: 1 }] }],
    ['종류 없음', { version: 1, name: '없음', rounds: 'ALL' }],
    ['객체 아님', 'text'],
  ])('SCR-048 다 읽지 못하는 규칙은 일부만 적지 않고 null이다: %s', (_name, raw) => {
    expect(textOf(raw)).toBeNull();
  });
});
