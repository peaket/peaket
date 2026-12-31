// 채점 도구(tools/local/assistant-eval.mjs)가 마지막에 낸 묶음을 읽는다. 값이 맞는지는 서버가 다시 본다.
import type { AnalysisEvaluation } from '@peaket/api-client/model';

const TEXTS = ['promptVersion', 'routerModel', 'sqlModel', 'ranAt'] as const;
const NUMBERS = ['metricCorrect', 'metricTotal', 'sqlCorrect', 'sqlTotal', 'inventedNumbers'] as const;

export function evaluationFrom(text: string): AnalysisEvaluation | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || typeof raw.boundaryPassed !== 'boolean') return null;
  if (!TEXTS.every((k) => typeof raw[k] === 'string') || !NUMBERS.every((k) => Number.isInteger(raw[k]))) return null;
  return Object.fromEntries([...TEXTS, ...NUMBERS, 'boundaryPassed'].map((k) => [k, raw[k]])) as unknown as AnalysisEvaluation;
}
