// 실제 값 화면의 태블릿·휴대폰 대시보드 판(F-03-1·F-03-3). 데스크톱(board-d)은 자리마다 ctx.live 분기를 두고,
// 태블릿·휴대폰(board-t·board-m)은 이 판으로 통째로 바꾼다(?state= 미리보기는 기존 보드 그대로다).
// - 위젯 아홉은 model/live-widgets.ts의 표대로: 서버 키가 있으면 원격 위젯, 없으면 '원천 없음' 카드.
// - 호스트가 그리는 키 다섯(실시간 표·버짓·포화도·진단)은 데스크톱과 같은 LiveSlots·RtSalesCell 부품을 쓴다.
// - 원천이 없는 보드 전용 위젯(봇 차단·추가 검증·제공자·비즈니스·Sentry·자동 조치)도 고정 숫자 대신 '원천 없음' 카드다.
import type { CSSProperties } from 'react';
import { DashboardWidget } from './DashboardWidget';
import { LiveAlertSlot, LiveBudgetSlot, LiveControlCard, LiveDiagnosticsSlot, LiveNoSource, LiveSaturationSlot } from './LiveSlots';
import { RtSalesCell } from '../RtSalesCell';

export type LiveBoardLayout = 'tablet' | 'phone';

const gridOf = (layout: LiveBoardLayout): CSSProperties => ({
  display: 'grid',
  gridTemplateColumns: layout === 'tablet' ? 'repeat(2,minmax(0,1fr))' : 'minmax(0,1fr)',
  gap: 12,
  alignItems: 'stretch',
});

/** 넓은 보드에서 두 칸을 쓰는 자리(휴대폰은 한 칸) */
const spanOf = (layout: LiveBoardLayout): CSSProperties | undefined => (layout === 'tablet' ? { gridColumn: 'span 2' } : undefined);

const Note = () => (
  <p className="t-xs muted" role="status">
    실제 값 화면입니다. 원천이 없는 위젯은 '원천 없음'으로 표시하고 고정 숫자를 그리지 않습니다.
  </p>
);

/** T=0 탭의 실제 값 판(경보·자동 제어·버짓·대기열 팀 다섯·실시간 표·원천 없는 넷) */
export function LiveT0Board({ eventId, layout }: { eventId: string | null; layout: LiveBoardLayout }) {
  return (
    <div className="col" role="tabpanel" id="panel-t0" aria-labelledby="tab-t0" data-live-board="t0" style={{ gap: 12 }}>
      <Note />
      <div style={gridOf(layout)}>
        <LiveAlertSlot style={spanOf(layout)} />
        <LiveControlCard eventId={eventId} />
        <LiveBudgetSlot id="w-burn" eventId={eventId} />
        <DashboardWidget name="queue-entry-throughput" eventId={eventId} style={spanOf(layout)} />
        <DashboardWidget name="queue-file" eventId={eventId} />
        <DashboardWidget name="queue-cdn-edge" eventId={eventId} />
        <DashboardWidget name="purchase-seat-hold" eventId={eventId} />
        <DashboardWidget name="purchase-payment-budget" eventId={eventId} />
        <RtSalesCell id="w-heat" style={spanOf(layout)} />
        <LiveNoSource
          id="w-bot"
          title="봇 차단"
          origin="봇 방어 지표"
          reason="차단·허니팟 접촉·봇 판정 강도는 아직 위젯 키에 연결되지 않았습니다."
          eventId={eventId}
        />
        <LiveNoSource
          id="w-verify"
          title="추가 검증 유입·통과율·이의 결과"
          origin="추가 검증 지표"
          reason="추가 검증 유입·통과율·이의 결과는 아직 위젯 키에 연결되지 않았습니다."
          eventId={eventId}
        />
        <LiveNoSource
          id="w-prov"
          title="제공자 성공률·p99"
          origin="제공자 지표"
          reason="본인확인·사람 확인·결제사 성공률과 p99는 아직 위젯 키에 연결되지 않았습니다."
          eventId={eventId}
          style={spanOf(layout)}
        />
        <LiveNoSource
          id="w-biz"
          title="비즈니스 지표"
          origin="실시간 표(OPS-160)"
          reason="전환율·잔여석 같은 비즈니스 숫자는 아직 위젯 키에 연결되지 않았습니다."
          eventId={eventId}
        />
      </div>
    </div>
  );
}

/** 판매 중 탭의 실제 값 판(경보·퍼널·입장 비율·실시간 표·결제사·버짓·대기 순서·포화도·Sentry·진단) */
export function LiveSalesBoard({ eventId, layout, auto = false }: { eventId: string | null; layout: LiveBoardLayout; auto?: boolean }) {
  return (
    <div className="col" role="tabpanel" id="panel-live" aria-labelledby="tab-live" data-live-board="live" style={{ gap: 12 }}>
      <Note />
      <div style={gridOf(layout)}>
        <LiveAlertSlot style={spanOf(layout)} />
        {auto ? (
          <LiveNoSource
            id="w-auto"
            title="걸린 자동 조치"
            origin="자동 조치 흐름(F-03-4)"
            reason="걸린 자동 조치·풀림 시각은 아직 화면에 잇는 위젯 키가 없습니다. 호스트의 자동 조치 흐름이 붙기 전까지 고정 숫자를 그리지 않습니다."
            eventId={eventId}
            style={spanOf(layout)}
          />
        ) : null}
        <DashboardWidget name="purchase-funnel" eventId={eventId} style={spanOf(layout)} />
        <DashboardWidget name="queue-admission-rate" eventId={eventId} />
        <RtSalesCell id="w-lheat" style={spanOf(layout)} />
        <DashboardWidget name="purchase-pg-status" eventId={eventId} />
        <LiveBudgetSlot id="w-lbud" eventId={eventId} />
        <DashboardWidget name="queue-order" eventId={eventId} />
        <LiveSaturationSlot id="w-lsat" eventId={eventId} />
        <LiveNoSource
          id="w-lerr"
          title="오류(Sentry)"
          origin="Sentry 연동(OPS-050)"
          kind="sentry"
          reason="배포 뒤 새 오류 종류·많이 난 오류 상위 5는 아직 위젯 키에 연결되지 않았습니다."
          eventId={eventId}
          style={spanOf(layout)}
        />
        <LiveDiagnosticsSlot id="w-ldiag" eventId={eventId} />
      </div>
    </div>
  );
}
