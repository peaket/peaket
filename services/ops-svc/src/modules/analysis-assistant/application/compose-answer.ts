// 셈한 결과로 답을 만든다(docs/features/analytics.md §8.6.1의 6·7). AI의 문장을 두 번 못 쓰면 서버가 그림을 골라 숫자만 보인다.
import { fillAnswer, FOLLOW_UPS_MAX, type FilledAnswer, type ShapeProblem } from '../domain/answer-shape.js';
import type { FollowUpName } from '../domain/follow-ups.js';
import type { AiClient, EventFacts } from '../domain/ports.js';
import type { Answer, Method, Provenance } from '../domain/question.js';
import type { ResultTable } from '../domain/result-table.js';
import { alternativesOf, drawable, fallbackBlock } from '../domain/templates.js';
import { answerFormatOf } from './ai-formats.js';
import { isRetryable, type AiSession } from './ask-ai.js';
import { EXPLAIN_RULES, explainMessage } from './prompts.js';

const RETRY_WORDS: Readonly<Record<ShapeProblem, string>> = {
  EMPTY: '결론이나 그림이 비었다',
  TOO_LONG: '글이 길다',
  NUMBER_IN_TEXT: '글에 숫자를 직접 썼다. {a}처럼 자리만 적는다',
  NUMBER_IN_WORDS: '글에 숫자를 말로 썼다. {a}처럼 자리만 적는다',
  MARKUP: 'HTML이나 주소를 썼다',
  BAD_REFERENCE: '자리와 refs가 맞지 않거나 셈할 수 없는 칸을 가리켰다',
  CANNOT_DRAW: '고른 칸으로 그릴 수 없는 그림이다',
  TITLE_NOT_REUSABLE: '그림 제목에 숫자나 공연명을 썼다',
  UNKNOWN_FOLLOW_UP: '목록에 없는 이어서 물을 질문이다',
};

export interface Calculated {
  readonly question: string;
  readonly table: ResultTable;
  readonly provenance: Provenance;
  readonly method: Method;
  readonly events: readonly EventFacts[];
  readonly offered: readonly FollowUpName[];
}

/** AI의 글 없이 서버가 만든 답 */
export function answerWithoutWords(c: Calculated): Answer {
  const { provenance, method, table } = c;
  return { provenance, method, table, conclusion: null, explanation: null, blocks: table.rows.length === 0 ? [] : [fallbackBlock(table)], alternatives: alternativesOf(table), followUps: c.offered.slice(0, FOLLOW_UPS_MAX) };
}

export async function composeAnswer(session: AiSession, router: AiClient, c: Calculated): Promise<{ readonly answer: Answer; readonly pickedByServer: boolean }> {
  const filled = await wordsFor(session, router, c);
  const plain = answerWithoutWords(c);
  if (!filled) return { answer: plain, pickedByServer: true };
  return { answer: { ...plain, conclusion: filled.conclusion, explanation: filled.explanation || null, blocks: filled.blocks, followUps: filled.followUps }, pickedByServer: false };
}

async function wordsFor(session: AiSession, router: AiClient, c: Calculated): Promise<FilledAnswer | undefined> {
  const templates = drawable(c.table);
  const { format, read } = answerFormatOf(c.table, templates, c.offered);
  const productionNames = c.events.map((e) => e.productionName);
  const context = { table: c.table, question: c.question, names: [...productionNames, ...c.events.map((e) => e.label)], productionNames };
  const notes = c.table.rows.some((row) => row.includes(null)) ? ['빈 칸(null)은 0이 아니라 아직 셀 수 없는 값이다.'] : [];
  let retry: string | undefined;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const message = explainMessage({ question: c.question, restated: c.provenance.restated, table: c.table, templates, followUps: c.offered, notes, ...(retry ? { retry } : {}) });
    const reply = await session.once(router, { purpose: 'EXPLAIN', rules: EXPLAIN_RULES, message, formats: [format], read: (_, value) => read(value) });
    if (reply.ok) {
      const result = fillAnswer(reply.value, context, c.offered);
      if (result.ok) return result.answer;
      retry = RETRY_WORDS[result.problem];
    } else if (!isRetryable(reply.failure)) return undefined;
  }
  return undefined;
}
