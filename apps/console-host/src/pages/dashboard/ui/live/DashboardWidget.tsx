// 대시보드 팀 위젯 아홉의 자리 하나(F-03-1, model/live-widgets.ts의 표). 실제 값 화면(ctx.live)에서만 쓴다.
// 서버 위젯 키가 있으면 원격 위젯(Module Federation)으로 그리고, 없으면 '원천 없음' 카드다(고정 숫자를 그리지 않는다).
// 보드 셋(데스크톱·태블릿·휴대폰)이 같은 매핑을 쓰게 이 부품 하나로 모은다.
import type { CSSProperties } from 'react';
import { RemoteWidget } from '../RemoteWidget';
import { LiveNoSource } from './LiveSlots';
import { teamWidgetOf } from '../../model/live-widgets';

export function DashboardWidget({ name, eventId, style }: { name: string; eventId: string | null; style?: CSSProperties }) {
  const w = teamWidgetOf(name);
  if (w.key !== null) {
    return <RemoteWidget remote={w.remote} name={w.name} title={w.title} style={style} />;
  }
  return <LiveNoSource id={w.id} title={w.title} origin={w.origin} reason={w.reason} eventId={eventId} widget={w.name} style={style} />;
}
