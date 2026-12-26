// SCR-047 부품들이 함께 쓰는 값의 표시.
import type { DetailView } from './live';

export const kst = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(new Date(t))
    .replace(/\s+/g, ' ');
};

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
