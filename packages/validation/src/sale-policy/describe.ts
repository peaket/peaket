// 판매 정책 규칙 하나를 사람이 읽는 문장으로 바꾼다(d5 §6.7 문법 1판). 등급·명단·회차는 ID 대신 이름으로 적는다.
import type { Condition, FactCondition, Outcome, RefundBand, SalePolicyRule } from './schema.js';

/** ID와 키를 사람이 아는 말로 바꾸는 법. 모르는 것이면 무엇을 모르는지 적은 말을 돌려준다 */
export interface SalePolicyNaming {
  round(eventId: string): string;
  grade(tierId: string): string;
  list(key: string): string;
  time(iso: string): string;
}

export interface SalePolicyRuleText {
  name: string;
  rounds: string;
  /** 구매 규칙의 적용 기간. 공제율 규칙에는 기간이 없어 null이다 */
  period: string | null;
  sentences: string[];
}

/** 조건 뒤에 오는 말: 그리고(고), 또는(거나), 경우(는) */
type Ending = 'and' | 'or' | 'end';
type Endings = Readonly<Record<Ending, string>>;

const IS: Endings = { and: '이고', or: '이거나', end: '인' };
const IS_NOT: Endings = { and: '이 아니고', or: '이 아니거나', end: '이 아닌' };
const LISTED: Endings = { and: '에 있고', or: '에 있거나', end: '에 있는' };
const NOT_LISTED: Endings = { and: '에 없고', or: '에 없거나', end: '에 없는' };

/** 이 문법이 모르는 사실·연산자를 만났다. 바깥에는 null로 알린다 */
class UnknownRule extends Error {}

const valuesOf = (c: FactCondition): string[] => {
  if (typeof c.eq === 'string') return [c.eq];
  if (c.in === undefined) throw new UnknownRule();
  return c.in;
};

/** 'R석 등급', 'R석·S석 가운데 한 등급' */
const oneOf = (names: readonly string[], noun: string): string => (names.length === 1 ? `${names[0]} ${noun}` : `${names.join('·')} 가운데 한 ${noun}`);

function quantityText(c: FactCondition, isNegated: boolean, ending: Ending): string {
  if (typeof c.eq === 'number') return isNegated ? `한 번에 사는 수가 ${c.eq}매보다 적거나 많${{ and: '고', or: '거나', end: '은' }[ending]}` : `한 번에 사는 수가 ${c.eq}매${IS[ending]}`;
  // 정수라 '3매 이하가 아님'은 '4매 이상'이다
  if (c.lte !== undefined) return `한 번에 사는 수가 ${isNegated ? `${c.lte + 1}매 이상` : `${c.lte}매 이하`}${IS[ending]}`;
  if (c.gte !== undefined) return `한 번에 사는 수가 ${isNegated ? `${c.gte - 1}매 이하` : `${c.gte}매 이상`}${IS[ending]}`;
  throw new UnknownRule();
}

const OPERATORS = ['has', 'eq', 'in', 'lte', 'gte'] as const;

function factText(c: FactCondition, isNegated: boolean, ending: Ending, naming: SalePolicyNaming): string {
  // 연산자가 둘이면 하나만 적게 되어 뜻이 달라진다
  if (OPERATORS.filter((op) => c[op] !== undefined).length !== 1) throw new UnknownRule();
  const is = (isNegated ? IS_NOT : IS)[ending];
  switch (c.fact) {
    case 'buyer.lists':
      if (c.has === undefined) throw new UnknownRule();
      return `${naming.list(c.has)}${(isNegated ? NOT_LISTED : LISTED)[ending]}`;
    case 'round':
      return `${oneOf(valuesOf(c).map(naming.round), '회차')}${isNegated ? is.replace('이 ', '가 ') : is}`;
    case 'grade':
      return `${oneOf(valuesOf(c).map(naming.grade), '등급')}${is}`;
    case 'quantity':
      return quantityText(c, isNegated, ending);
    default:
      throw new UnknownRule();
  }
}

/** '아님'은 안쪽 조건까지 밀어 넣는다. 묶음 안의 묶음은 괄호로 갈라 '그리고'와 '또는'이 섞여도 한 뜻으로 읽힌다 */
function conditionText(c: Condition, isNegated: boolean, ending: Ending, naming: SalePolicyNaming, isNested = false): string {
  if ('fact' in c) return factText(c, isNegated, ending, naming);
  if ('not' in c) return conditionText(c.not, !isNegated, ending, naming, isNested);
  const parts = 'all' in c ? c.all : c.any;
  const joint: Ending = 'all' in c === isNegated ? 'or' : 'and';
  const text = parts.map((part, i) => conditionText(part, isNegated, i === parts.length - 1 ? ending : joint, naming, true)).join(' ');
  return isNested && parts.length > 1 ? `(${text})` : text;
}

function outcomeText(o: Outcome): string {
  if ('limitPerPerson' in o) return `한 사람이 ${o.limitPerPerson}매까지 살 수 있습니다`;
  if ('allow' in o) return '살 수 있습니다';
  return o.deny === 'PRESALE_ONLY' ? '살 수 없습니다(선예매 대상만 사는 기간)' : '살 수 없습니다(지금 팔지 않는 등급)';
}

function purchaseSentences({ if: condition, then, else: otherwise }: NonNullable<SalePolicyRule['rule']>, naming: SalePolicyNaming): string[] {
  if (condition === undefined) return [outcomeText(then)];
  return [`${conditionText(condition, false, 'end', naming)} 경우 ${outcomeText(then)}`, otherwise ? `그 밖에는 ${outcomeText(otherwise)}` : '그 밖에는 이 규칙을 적용하지 않습니다'];
}

function refundText({ daysLeft: { gte, lte }, rate }: RefundBand): string {
  const last = lte === 0 ? '당일' : `${lte}일 전`;
  const days = gte === lte ? last : `${gte === 0 ? '당일' : gte}~${last}`;
  return `공연 ${days}에 취소하면 ${rate}%를 공제합니다`;
}

function periodText(during: SalePolicyRule['during'], naming: SalePolicyNaming): string {
  if (!during) return '기간 제한 없음';
  return during.to === undefined ? `${naming.time(during.from)}부터 계속` : `${naming.time(during.from)}부터 ${naming.time(during.to)} 전까지`;
}

/** 이 문법이 모르는 사실·연산자가 들었거나, 구매 규칙과 공제율 가운데 꼭 하나가 아니면 null이다 */
export function describeSalePolicyRule(rule: SalePolicyRule, naming: SalePolicyNaming): SalePolicyRuleText | null {
  const base = { name: rule.name, rounds: rule.rounds === 'ALL' ? '모든 회차' : rule.rounds.map(naming.round).join(', ') };
  if (rule.refundFee) {
    if (rule.rule || rule.during) return null;
    return { ...base, period: null, sentences: [...rule.refundFee.map(refundText), '적지 않은 날짜에는 기본 공제율을 씁니다'] };
  }
  if (!rule.rule) return null;
  try {
    return { ...base, period: periodText(rule.during, naming), sentences: purchaseSentences(rule.rule, naming) };
  } catch (e) {
    if (e instanceof UnknownRule) return null;
    throw e;
  }
}
