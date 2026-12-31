// AI가 낼 수 있는 답의 모양(docs/features/analytics.md §8.6.5). 원본은 여기의 Zod 스키마 하나이고, AI에 줄 JSON 스키마와 서버 검사를 함께 만든다.
// 두 AI가 받지 않는 개수·길이 제한은 보낼 때만 빼고, 받은 값은 원래 스키마로 다시 검사한다.
import { z } from 'zod';
import type { AiFormat } from '../domain/ports.js';
import { CALCS, BLOCKS_MAX, type AnswerShape } from '../domain/answer-shape.js';
import type { FollowUpName } from '../domain/follow-ups.js';
import { GUIDE } from '../gen/guide.js';
import type { ResultTable } from '../domain/result-table.js';
import type { Template } from '../domain/templates.js';
import { UNITS } from '../domain/units.js';

export const METRICS_MAX = 6;
const INSTEAD_MAX = 3;
const metricName = z.enum(GUIDE.metrics.map((m) => m.name) as [string, ...string[]]);
const compare = z.enum(['none', 'previous', 'same_size', 'words']);
const compareWithoutBaseline = z.enum(['none', 'previous', 'words']);
const short = z.string().max(100);
const reason = z.enum(['NO_DATA', 'PERSON', 'FORECAST', 'UNRELATED']);

const choiceSchemas = {
  use_metrics: z.strictObject({ metrics: z.array(metricName).min(1).max(METRICS_MAX), compare, compareWords: short }),
  needs_sql: z.strictObject({ compare: compareWithoutBaseline, compareWords: short, instead: z.array(metricName).max(INSTEAD_MAX) }),
  ask_back: z.strictObject({ question: z.string().min(1).max(200), options: z.array(short.min(1)).min(2).max(4) }),
  cannot_answer: z.strictObject({ reason, missing: short, instead: z.array(metricName).max(INSTEAD_MAX) }),
} as const;
const CHOICE_WORDS: Readonly<Record<keyof typeof choiceSchemas, string>> = {
  use_metrics: '지표 목록의 지표로 답할 수 있다. compare는 견줄 회차다. words일 때만 compareWords에 질문에 나온 말을 그대로 옮기고, 아니면 빈 글을 둔다.',
  needs_sql: '지표에 없는 나눔이나 계산이 필요하다. SQL은 쓰지 않는다. instead에는 SQL을 쓸 수 없을 때 대신 볼 지표를 적는다.',
  ask_back: '질문이 여러 뜻이라 하나를 고를 수 없다. 되물을 말과 선택지 둘에서 넷을 적는다.',
  cannot_answer: '자료가 없거나, 사람 한 명에 대한 것이거나, 앞일 예측이거나, 분석과 상관없는 질문이다. missing에는 없는 자료의 이름을 적는다.',
};

export type Choice = { [K in keyof typeof choiceSchemas]: { readonly tool: K } & z.output<(typeof choiceSchemas)[K]> }[keyof typeof choiceSchemas];

const sqlSchema = z.strictObject({
  restated: z.string().min(1).max(400),
  cannotAnswer: z.strictObject({ reason, missing: short }).nullable(),
  views: z.array(z.string().max(60)).max(11),
  sql: z.string().max(4_000).nullable(),
  columns: z.array(z.strictObject({ name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/), label: z.string().min(1).max(40), unit: z.enum(UNITS) })).max(8),
});
export type WrittenSql = z.output<typeof sqlSchema>;

function answerSchema(table: ResultTable, templates: readonly Template[], followUps: readonly FollowUpName[]) {
  const column = z.enum(table.columns.map((c) => c.name) as [string, ...string[]]);
  const columnOrNone = z.enum(['', ...table.columns.map((c) => c.name)]);
  return z.strictObject({
    conclusion: z.string(),
    explanation: z.string(),
    refs: z.array(z.strictObject({ key: z.string().regex(/^[a-z][a-z0-9]{0,7}$/), calc: z.enum(CALCS), column, row: z.int().min(0), otherRow: z.int().min(0) })).max(20),
    blocks: z.array(z.strictObject({ template: z.enum(templates as unknown as [Template, ...Template[]]), title: z.string(), label: columnOrNone, value: columnOrNone, series: columnOrNone, total: columnOrNone, points: z.array(z.string()) })).min(1).max(BLOCKS_MAX),
    // 고를 질문이 없으면 빈 목록만 된다
    followUps: z.array(followUps.length > 0 ? z.enum(followUps as unknown as [string, ...string[]]) : z.string().max(0)),
  });
}

/** 두 AI가 받지 않는 낱말. 뺀 제한은 받은 뒤 원래 스키마가 잡는다 */
const NOT_ACCEPTED = new Set(['$schema', 'minItems', 'maxItems', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'pattern', 'default']);

function acceptedByProviders(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(acceptedByProviders);
  if (typeof node !== 'object' || node === null) return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    // properties 아래의 이름은 낱말이 아니라 칸 이름이다
    if (key === 'properties') out[key] = Object.fromEntries(Object.entries(value as object).map(([name, schema]) => [name, acceptedByProviders(schema)]));
    else if (key === 'const') out.enum = [value];
    else if (key === 'oneOf') out.anyOf = acceptedByProviders(value);
    else if (!NOT_ACCEPTED.has(key)) out[key] = acceptedByProviders(value);
  }
  return out;
}
const jsonSchema = (schema: z.ZodType): Readonly<Record<string, unknown>> => acceptedByProviders(z.toJSONSchema(schema)) as Record<string, unknown>;

export const CHOICE_FORMATS: readonly AiFormat[] = (Object.keys(choiceSchemas) as (keyof typeof choiceSchemas)[]).map((name) => ({ name, description: CHOICE_WORDS[name], schema: jsonSchema(choiceSchemas[name]) }));

export function choiceFrom(format: string, value: unknown): Choice | undefined {
  if (!(format in choiceSchemas)) return undefined;
  const parsed = choiceSchemas[format as keyof typeof choiceSchemas].safeParse(value);
  return parsed.success ? ({ tool: format, ...parsed.data } as Choice) : undefined;
}

export const SQL_FORMAT: AiFormat = { name: 'write_query', description: '조회 SQL 하나, 또는 뷰로 답할 수 없는 까닭', schema: jsonSchema(sqlSchema) };

/** SQL과 답할 수 없는 까닭 가운데 꼭 하나만 있어야 한다 */
export function sqlFrom(value: unknown): WrittenSql | undefined {
  const parsed = sqlSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const { sql, cannotAnswer, columns } = parsed.data;
  const hasSql = sql !== null && sql.trim() !== '';
  if (hasSql === (cannotAnswer !== null) || (hasSql && columns.length === 0)) return undefined;
  return parsed.data;
}

export interface AnswerFormat {
  readonly format: AiFormat;
  read(value: unknown): AnswerShape | undefined;
}

/** 칸과 템플릿은 이 결과로 고를 수 있는 것만 목록에 넣는다. 없는 칸을 가리키는 답이 나오지 않는다 */
export function answerFormatOf(table: ResultTable, templates: readonly Template[], followUps: readonly FollowUpName[]): AnswerFormat {
  const schema = answerSchema(table, templates, followUps);
  const orNull = (name: string): string | null => (name === '' ? null : name);
  return {
    format: { name: 'explain', description: '결론, 짧은 설명, 그림의 설정값', schema: jsonSchema(schema) },
    read(value) {
      const parsed = schema.safeParse(value);
      if (!parsed.success) return undefined;
      const { blocks, ...rest } = parsed.data;
      return { ...rest, blocks: blocks.map((b) => ({ ...b, label: orNull(b.label), value: orNull(b.value), series: orNull(b.series), total: orNull(b.total) })) };
    },
  };
}
