// SCR-024 규칙 폼 ↔ 규칙 AST(ADR-0261 결정 3·13). 화면과 시험이 같은 순수 함수를 쓴다.
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import { kstInputToIso, kstInputValue } from '@/shared/lib/kst';

export type FormKind = 'presale' | 'grade' | 'refund';
/** 숫자 칸의 값. 비어 있으면 null이다(0으로 바꿔 보내지 않는다) */
export type FormNumber = number | null;
export interface RuleForm {
  kind: FormKind;
  name: string;
  from: string;
  to: string;
  listKey: string;
  limit: FormNumber;
  grade: string;
  daysFrom: FormNumber;
  daysTo: FormNumber;
  rate: FormNumber;
}

export const DEFAULT_FORM: RuleForm = { kind: 'presale', name: '팬클럽 선예매', from: '', to: '', listKey: '', limit: 2, grade: 'R', daysFrom: 7, daysTo: 9, rate: 10 };

const DEFAULT_NAME: Record<FormKind, string> = { presale: DEFAULT_FORM.name, grade: '등급 판매 여부', refund: '7~9일 전 취소 공제율' };

/** 새 규칙의 폼. 명단과 등급은 사람이 고르게 비워 둔다 */
export const newForm = (kind: FormKind = 'presale'): RuleForm => ({ ...DEFAULT_FORM, kind, name: DEFAULT_NAME[kind], listKey: '', grade: '' });

/** 종류만 바꾼다. 적은 값은 그대로 두고, 손대지 않은 처음 이름만 그 종류의 것으로 바꾼다 */
export const withKind = (form: RuleForm, kind: FormKind): RuleForm => ({ ...form, kind, name: form.name === DEFAULT_NAME[form.kind] ? DEFAULT_NAME[kind] : form.name });

/** 저장된 규칙의 종류 */
export function kindOf(r: SalePolicyRule): FormKind {
  if (r.refundFee) return 'refund';
  const cond = r.rule?.if;
  if (cond && 'fact' in cond && cond.fact === 'grade') return 'grade';
  return 'presale';
}

/** 목록에 보이는 한 줄 요약. gradeName은 등급 ID를 사람이 아는 이름으로 바꾼다 */
export function summaryOf(r: SalePolicyRule, gradeName: (gradeId: string) => string = (id) => id): string {
  if (r.refundFee) return r.refundFee.map((b) => `${b.daysLeft.gte}~${b.daysLeft.lte}일 전 ${b.rate}%`).join(' · ');
  const then = r.rule?.then;
  if (then && 'deny' in then) {
    const cond = r.rule?.if;
    const grade = cond && 'fact' in cond && cond.fact === 'grade' && typeof cond.eq === 'string' ? cond.eq : null;
    return grade === null ? '예매 제한' : `${gradeName(grade)} 판매하지 않음`;
  }
  if (then && 'limitPerPerson' in then) return `1인 ${then.limitPerPerson}매`;
  return '허용';
}

/** 폼 값을 규칙 하나로. from이 비면 기간 없이(계속)다. 빈 숫자 칸은 부르기 전에 걸러야 한다(rule-check.ts) */
export function ruleFromForm(f: RuleForm): SalePolicyRule {
  const numberOf = (n: FormNumber) => n ?? Number.NaN;
  if (f.kind === 'refund') {
    return { version: 1, name: f.name, rounds: 'ALL', refundFee: [{ daysLeft: { gte: numberOf(f.daysFrom), lte: numberOf(f.daysTo) }, rate: numberOf(f.rate) }] };
  }
  if (f.kind === 'grade') return { version: 1, name: f.name, rounds: 'ALL', rule: { if: { fact: 'grade', eq: f.grade }, then: { deny: 'GRADE_NOT_ON_SALE' } } };
  return {
    version: 1,
    name: f.name,
    rounds: 'ALL',
    ...(f.from ? { during: { from: kstInputToIso(f.from), ...(f.to ? { to: kstInputToIso(f.to) } : {}) } } : {}),
    rule: { if: { fact: 'buyer.lists', has: f.listKey }, then: { limitPerPerson: numberOf(f.limit) }, else: { deny: 'PRESALE_ONLY' } },
  };
}

/** 저장된 규칙을 폼 값으로 되돌린다(고치기). 폼에 칸이 없는 것은 버리므로 isFormRule이 참인 규칙에만 고친 값을 넣는다 */
export function formOf(r: SalePolicyRule): RuleForm {
  const kind = kindOf(r);
  const cond = r.rule?.if;
  const then = r.rule?.then;
  return {
    ...DEFAULT_FORM,
    kind,
    name: r.name,
    from: kstInputValue(r.during?.from),
    to: kstInputValue(r.during?.to),
    listKey: cond && 'fact' in cond && cond.has ? cond.has : '',
    limit: then && 'limitPerPerson' in then ? then.limitPerPerson : 2,
    grade: cond && 'fact' in cond && typeof cond.eq === 'string' ? cond.eq : 'R',
    daysFrom: r.refundFee?.[0]?.daysLeft.gte ?? 7,
    daysTo: r.refundFee?.[0]?.daysLeft.lte ?? 9,
    rate: r.refundFee?.[0]?.rate ?? 10,
  };
}

/** 고치려고 연 규칙의 폼. 등급 규칙이 아니면 등급을 비워, 종류를 바꿨을 때 없는 등급이 골라진 채로 있지 않게 한다 */
export function editFormOf(r: SalePolicyRule): RuleForm {
  const form = formOf(r);
  return form.kind === 'grade' ? form : { ...form, grade: '' };
}

/** 칸의 차례를 맞추고 빈 칸을 뺀 값. 서버(jsonb)는 저장한 칸의 차례를 지키지 않는다 */
function ordered(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(ordered);
  if (typeof v !== 'object' || v === null) return v;
  const entries = Object.entries(v).filter(([, x]) => x !== undefined);
  return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, ordered(x)]));
}

/** 두 규칙의 뜻이 같은가. 시각은 적은 꼴이 달라도 같은 순간이면 같다 */
export function isSameRule(a: SalePolicyRule, b: SalePolicyRule): boolean {
  const comparable = ({ during, ...rest }: SalePolicyRule) =>
    JSON.stringify(ordered({ ...rest, during: during && { from: Date.parse(during.from), to: during.to === undefined ? undefined : Date.parse(during.to) } }));
  return comparable(a) === comparable(b);
}

/**
 * 폼으로 그대로 되돌릴 수 있는 규칙인가(ADR-0520 결정 4). 폼에 넣었다 꺼낸 것이 처음과 다르면 폼이 모르는 조건이 있는 것이다.
 * 폼의 시각 칸은 분까지라 초가 있는 시각도 여기서 걸린다
 */
export const isFormRule = (r: SalePolicyRule): boolean => isSameRule(ruleFromForm(formOf(r)), r);
