// SCR-024 규칙을 넣기 전의 검사와, 서버의 422를 사람 말로 바꾸는 표(ADR-0261 결정 3, d5 §6.7 '입력 오류').
// 뜻 검사는 서버와 같은 parseSalePolicy다. 여기서는 어느 칸의 무엇인지만 정한다.
import '@peaket/validation/zod-browser';
import { parseSalePolicy, type SalePolicyContext, type SalePolicyIssue, type SalePolicyRule } from '@peaket/validation/sale-policy';
import { ruleFromForm, type FormNumber, type RuleForm } from './form';

export type RuleField = Exclude<keyof RuleForm, 'kind'>;
/** 폼의 오류. field가 없으면 어느 한 칸의 것이 아니다 */
export interface FormIssue {
  field?: RuleField;
  message: string;
}

/** 규칙 하나의 상한은 계약(openapi SalePolicyRule)의 값이다. 넘는 값은 모양 오류라 뜻 검사까지 가지 못한다 */
const NAME_MAX = 40;
const DAYS_MAX = 365;

const isWhole = (n: FormNumber, min: number, max: number): n is number => n !== null && Number.isInteger(n) && min <= n && n <= max;

/** 뜻 검사에 넣을 수 있는 모양인가. 비었거나 범위 밖인 칸을 알린다 */
function shapeIssues(f: RuleForm): FormIssue[] {
  const issues: FormIssue[] = [];
  const add = (field: RuleField, message: string) => issues.push({ field, message });
  if (f.name.trim() === '') add('name', '규칙 이름을 적어 주세요');
  else if ([...f.name].length > NAME_MAX) add('name', `규칙 이름은 ${NAME_MAX}자까지 적을 수 있습니다`);
  if (f.kind === 'presale') {
    // 끝만 적으면 기간이 통째로 빠지므로 말없이 넘기지 않는다
    if (f.to !== '' && f.from === '') add('from', '적용 끝을 적었으면 적용 시작도 적어 주세요');
    if (f.listKey === '') add('listKey', '명단을 골라 주세요');
    if (!isWhole(f.limit, 1, 10)) add('limit', '1인 한도를 1 이상의 정수로 적어 주세요');
  }
  if (f.kind === 'grade' && f.grade === '') add('grade', '판매하지 않을 등급을 골라 주세요');
  if (f.kind === 'refund') {
    if (!isWhole(f.daysFrom, 0, DAYS_MAX)) add('daysFrom', `남은 일수를 0~${DAYS_MAX}의 정수로 적어 주세요`);
    if (!isWhole(f.daysTo, 0, DAYS_MAX)) add('daysTo', `남은 일수를 0~${DAYS_MAX}의 정수로 적어 주세요`);
    if (!isWhole(f.rate, 0, 100)) add('rate', '공제율을 0~100의 정수로 적어 주세요');
  }
  return issues;
}

const FIELD_OF_PATH: Record<string, RuleField> = {
  '/during/from': 'from',
  '/during/to': 'to',
  '/rule/if/has': 'listKey',
  '/rule/if/eq': 'grade',
  '/rule/then/limitPerPerson': 'limit',
  '/refundFee/0/daysLeft': 'daysTo',
  '/refundFee/0/rate': 'rate',
};

/** 오류 코드 → 사람 말. 서버가 새 코드를 더해도 코드를 그대로 보이지 않는다 */
export function issueText({ path, code }: Pick<SalePolicyIssue, 'path'> & { code: string }): string {
  switch (code) {
    case 'WINDOW_INVALID':
      return path.startsWith('/refundFee') ? '남은 일수의 이하 값이 이상 값보다 작습니다' : '적용 기간이 맞지 않습니다. 적용 끝은 적용 시작보다 늦어야 합니다';
    case 'UNKNOWN_ROUND':
      return '이 공연에 없는 회차를 가리킵니다';
    case 'UNKNOWN_GRADE':
      return '지금 좌석맵에 없는 등급을 가리킵니다';
    case 'LIST_KEY_INVALID':
      return '명단을 가리키는 키의 꼴이 올바르지 않습니다. 명단을 다시 골라 주세요';
    case 'LIMIT_ABOVE_EVENT':
      return '1인 한도가 회차의 1인 한도를 넘습니다';
    case 'REFUND_RATE_ABOVE_CAP':
      return '공제율이 그 기간의 상한을 넘습니다';
    case 'REFUND_BAND_OVERLAP':
      return '같은 회차의 다른 공제율 구간과 날짜가 겹칩니다';
    case 'TOO_MANY_REFUND_BANDS':
      return '한 회차의 공제율 구간이 너무 많습니다';
    case 'TOO_MANY_RULES':
      return '규칙은 공연마다 20개까지 둘 수 있습니다';
    case 'RULE_TOO_LARGE':
      return '규칙 하나의 내용이 너무 큽니다';
    case 'TOO_DEEP':
    case 'TOO_MANY_CONDITIONS':
      return '조건이 너무 많거나 깊습니다';
    default:
      return '조건을 읽을 수 없어 받아들이지 않았습니다';
  }
}

const rulesIssues = (rules: readonly SalePolicyRule[], ctx: SalePolicyContext): SalePolicyIssue[] => {
  const parsed = parseSalePolicy(rules, ctx);
  return parsed.ok ? [] : parsed.errors;
};

/** 이 남은 일수 구간에서 받아들이는 가장 큰 공제율. 상한 표(POL-032)를 옮겨 적지 않고 같은 검사로 찾는다 */
function refundCapOf(rule: SalePolicyRule, ctx: SalePolicyContext): number {
  const [band] = rule.refundFee ?? [];
  for (let rate = band?.rate ?? 0; rate > 0; rate -= 1) {
    const issues = rulesIssues([{ ...rule, refundFee: [{ ...band!, rate }] }], ctx);
    if (!issues.some((x) => x.code === 'REFUND_RATE_ABOVE_CAP')) return rate;
  }
  return 0;
}

/** 폼의 칸 옆에 보일 글: 지금 값과 고칠 값을 함께 적는다 */
function fieldText(issue: SalePolicyIssue, rule: SalePolicyRule, ctx: SalePolicyContext): string {
  if (issue.code === 'LIMIT_ABOVE_EVENT') return `1인 한도는 회차 가운데 가장 작은 한도인 ${Math.min(...ctx.rounds.map((r) => r.perPersonLimit))}매까지 적을 수 있습니다`;
  if (issue.code === 'REFUND_RATE_ABOVE_CAP' && rule.refundFee?.[0]) {
    const { daysLeft, rate } = rule.refundFee[0];
    return `공제율 ${rate}%는 공연일 ${daysLeft.gte}~${daysLeft.lte}일 전 상한 ${refundCapOf(rule, ctx)}%를 넘습니다`;
  }
  return issueText(issue);
}

export interface RuleCheckInput {
  form: RuleForm;
  /** 지금 목록의 규칙들 */
  rules: readonly SalePolicyRule[];
  /** 폼의 규칙이 들어갈 자리. rules.length면 맨 뒤에 더한다 */
  at: number;
  ctx: SalePolicyContext;
  /** 회차의 한도를 바꾼 변경분이 있어, 공연 답의 한도가 서버가 검사에 쓰는 한도보다 옛것일 수 있다. 한도는 저장할 때 서버가 본다 */
  mayHaveOldLimits: boolean;
}

export type RuleCheck = { ok: true; rule: SalePolicyRule } | { ok: false; issues: FormIssue[] };

/** 폼의 규칙을 목록에 넣어도 되는가. 넣기 전부터 틀려 있던 다른 규칙은 막지 않는다(그 규칙은 저장할 때 서버가 알린다) */
export function checkRule({ form, rules, at, ctx, mayHaveOldLimits }: RuleCheckInput): RuleCheck {
  const shape = shapeIssues(form);
  if (shape.length > 0) return { ok: false, issues: shape };
  const rule = ruleFromForm(form);
  const next = [...rules.slice(0, at), rule, ...rules.slice(at + 1)];
  let before: SalePolicyIssue[];
  let after: SalePolicyIssue[];
  try {
    before = rulesIssues(rules, ctx);
    after = rulesIssues(next, ctx);
  } catch {
    return { ok: false, issues: [{ message: '입력한 규칙의 모양이 올바르지 않습니다. 적은 값을 확인해 주세요' }] };
  }
  const wasThere = (x: SalePolicyIssue) => before.some((y) => y.rule === x.rule && y.path === x.path && y.code === x.code);
  const issues = after.flatMap((x): FormIssue[] => {
    if (mayHaveOldLimits && x.code === 'LIMIT_ABOVE_EVENT') return [];
    if (x.rule === at) return [{ field: FIELD_OF_PATH[x.path], message: fieldText(x, rule, ctx) }];
    return wasThere(x) ? [] : [{ message: ruleIssueText(x, next) }];
  });
  return issues.length > 0 ? { ok: false, issues } : { ok: true, rule };
}

/** 어느 규칙의 무엇인지. 이름이 같은 규칙이 둘일 수 있어 차례도 적는다 */
export function ruleIssueText(issue: { rule: number; path: string; code: string }, rules: readonly SalePolicyRule[]): string {
  const rule = rules[issue.rule];
  // 규칙 수 초과는 규칙 하나의 잘못이 아니다
  if (!rule || issue.code === 'TOO_MANY_RULES') return issueText(issue);
  return `${issue.rule + 1}번째 규칙 '${rule.name}': ${issueText(issue)}`;
}
