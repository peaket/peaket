// 견본 보드(board-d) 위젯 머리 '자세히 보기 ↗'의 목업 주소. 실제 값 화면의 링크는 ui/live/frame.tsx의 DetailAnchor가 만든다.
import { GRAFANA } from '@/entities/alert';

/** 보드 마크업이 어느 위젯의 링크인지 읽히게 이름을 받는다(목업 주소는 모두 같다) */
export function boardDetail(_panel: string, _kind: 'grafana' | 'sentry' = 'grafana'): { href: string; target: '_blank'; rel: string } {
  return { href: GRAFANA, target: '_blank', rel: 'noreferrer' };
}
