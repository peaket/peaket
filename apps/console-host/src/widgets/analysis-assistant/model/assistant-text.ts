// 분석 도우미의 화면 글(d5 §7.2). 서버의 상태 이름을 화면에 그대로 보이지 않는다.
import type { AnalysisCannotAnswer, AnalysisColumn, AnalysisProvenance, AnalysisQuestion, AnalysisTable } from '@peaket/api-client/model';
import { failureOf } from '@/shared/api/ops-read';

const UNIT_WORDS: Readonly<Record<string, string>> = { SEAT: '석', PERSON: '명', COUNT: '건', TICKET: '장', WON: '원', MINUTE: '분', MILLISECOND: 'ms', MULTIPLE: '배' };
export const unitWord = (unit: string): string => (unit === 'RATIO' ? '%' : (UNIT_WORDS[unit] ?? ''));

export const NOT_COUNTED = '아직 셀 수 없습니다';

export function cellText(value: string | number | null, unit: string): string {
  if (value === null) return NOT_COUNTED;
  if (typeof value === 'string') return value;
  if (unit === 'RATIO') return `${(value * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`;
  return `${value.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}${unitWord(unit)}`;
}

/** 줄마다 단위가 다르면 줄의 단위를 쓴다 */
export const unitOf = (table: AnalysisTable, row: number, column: AnalysisColumn): string => (column.unit === 'NONE' && column.type === 'NUMBER' ? (table.rowUnits[row] ?? 'NONE') : column.unit);

export const stepText = (step: AnalysisQuestion['step']): string => {
  if (step === 'WRITING_SQL') return '계산 방법을 만들고 있습니다. 40초쯤 걸릴 수 있습니다';
  if (step === 'CALCULATING') return '숫자를 계산하고 있습니다';
  if (step === 'EXPLAINING') return '답을 정리하고 있습니다';
  return '질문을 살펴보고 있습니다';
};

const CANNOT_TEXT: Readonly<Record<string, string>> = {
  PERSON: '사람 한 명에 대한 질문에는 답하지 않습니다',
  FORECAST: '앞으로의 일은 집계로 답할 수 없습니다',
  UNRELATED: '공연 분석과 상관없는 질문에는 답하지 않습니다',
  NOT_CALCULATED: '이 질문은 지금 계산할 수 없습니다',
  TOO_BIG: '계산이 너무 커서 멈췄습니다. 기간이나 등급을 좁혀 다시 물어 주세요',
};
export function cannotText({ reason, missing }: AnalysisCannotAnswer): string {
  if (CANNOT_TEXT[reason]) return CANNOT_TEXT[reason];
  return missing ? `${missing} 데이터가 없어 답할 수 없습니다` : '이 질문에 답할 데이터가 없습니다';
}

export const sourceText = (source: string): string => (source === 'AI_SQL' ? 'AI가 쓴 계산' : '정한 지표로 계산');

const TIER_TOTAL_TEXT: Readonly<Record<string, string>> = {
  SAME: '등급 합계가 정한 지표와 같습니다',
  NOT_CHECKED: '등급 합계를 확인하지 못했습니다',
  DIFFERENT: 'AI가 쓴 계산이 정한 지표와 맞지 않아 정한 지표의 값을 보입니다',
};
export const tierTotalText = ({ tierTotals }: AnalysisProvenance): string | null => (tierTotals === null ? null : (TIER_TOTAL_TEXT[tierTotals] ?? null));

export const conditionText = ({ source, conditions, events }: AnalysisProvenance): string | null => {
  if (source !== 'AI_SQL') return null;
  if (conditions.length > 0) return `건 조건: ${conditions.join(' · ')}`;
  return `건 조건 없음(${events.length > 1 ? '견준 회차' : '이 회차'} 전체)`;
};
export const UNTRANSLATED = '글로 옮기지 못한 조건이 있습니다. [계산 방법]의 SQL을 확인해 주세요';

const TEMPLATE_TEXT: Readonly<Record<string, string>> = { stat: '핵심 숫자', timeline: '시간 흐름', bars: '비교', funnel: '단계별 감소', table: '표', summary: '종합 요약', heatmap: '시간 × 등급', sections: '구역별 좌석' };
export const templateText = (template: string): string => TEMPLATE_TEXT[template] ?? '표';

/** 서버가 거절한 까닭 */
export function assistantProblem(error: unknown): string {
  const { status, type = '' } = failureOf(error);
  if (type.endsWith('analysis-question-running')) return '앞 질문의 답을 만들고 있습니다. 끝난 뒤 물어 주세요';
  if (type.endsWith('analysis-limit-reached')) return '물을 수 있는 횟수를 다 썼습니다. 고정한 차트는 그대로 볼 수 있습니다';
  if (type.endsWith('analysis-assistant-closed')) return '분석 도우미를 아직 켜지 않았습니다';
  if (type.endsWith('analysis-pin-limit')) return '고정한 차트가 너무 많습니다. 쓰지 않는 것을 풀어 주세요';
  if (type.endsWith('analysis-settings-not-ready')) return '여는 조건을 아직 채우지 못했습니다. 아래의 조건을 확인해 주세요';
  if (type.endsWith('precondition-failed')) return '그 사이에 다른 사람이 설정을 바꿨습니다. 다시 읽었으니 확인해 주세요';
  if (type.endsWith('analysis-review-state')) return '이미 확인했거나 정답을 먼저 적어야 하는 답입니다';
  return status === 404 ? '찾을 수 없습니다. 다시 읽어 주세요' : '하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}
