// SCR-047 부품들이 함께 쓰는 값의 표시.
import type { DetailView } from './live';

const PG_LABELS: Readonly<Record<string, string>> = { TOSS: '토스페이먼츠', PORTONE: '포트원', SIMULATOR: '모의 결제사' };
export const pgLabel = (pg: string): string => PG_LABELS[pg] ?? '다른 결제사';

const SHARE_STATE_LABELS: Readonly<Record<string, string>> = { RUNNING: '진행 중', PAUSED: '일시정지', COMPLETED: '끝남' };
/** 결제사 몫 하나의 상태 */
export const shareStateLabel = (state: string): string => SHARE_STATE_LABELS[state] ?? '확인 필요';

export function kindLabel(v: DetailView['kind']): string {
  if (v === 'CANCEL') return '취소';
  if (v === 'POSTPONE') return '연기';
  return '알 수 없음';
}

export function faultLabel(v: DetailView['faultOpinion']): string {
  if (v === 'ORGANIZER') return '주최 측 귀책';
  if (v === 'FORCE_MAJEURE') return '불가항력';
  if (v === 'CONTENT_CHANGE') return '공연 내용 변경';
  return '—';
}

export const won = (n: number): string => `₩${n.toLocaleString('ko-KR')}`;
export const countOf = (n: number): string => `${n.toLocaleString('ko-KR')}건`;
