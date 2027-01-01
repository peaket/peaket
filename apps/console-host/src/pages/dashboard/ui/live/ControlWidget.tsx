// T=0 탭의 자동 제어(늘 여는 흐름 control 사건). 위 상태 바의 배지와 같은 값을 자세히 보인다.
import type { ReactNode } from 'react';
import { useLiveHost, type LiveControl } from '@/shared/model/live-host';
import { PauseRemaining } from '@/shared/ui/PauseRemaining';
import { controlInputLabel } from '../../model/control-text';
import { fmt, kst, LiveFrame } from './frame';

const STATUS: Record<LiveControl['kind'], { text: string; tone: string }> = {
  ok: { text: '정상', tone: 'slo slo-ok' },
  paused: { text: '일시정지', tone: 'slo slo-burning' },
  'raise-stopped': { text: '자동 증액 멈춤', tone: 'slo slo-burning' },
  'no-input': { text: '입력 없음', tone: 'slo slo-breached' },
  'emergency-stop': { text: '긴급 정지', tone: 'slo slo-breached' },
  unknown: { text: '받지 못함', tone: 'slo slo-stale' },
};

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <li className="row between">
      <span>{label}</span>
      <span className="num">{children}</span>
    </li>
  );
}

export function ControlWidget({ eventId, foldName }: { eventId: string | null; foldName: string }) {
  const control = useLiveHost((s) => s.control);
  const { text, tone } = STATUS[control.kind] ?? STATUS.unknown;
  const badge = <span className={tone}>{text}</span>;
  const missing = (control.inputStaleKinds ?? []).map(controlInputLabel).join('·');
  return (
    <LiveFrame id="w-ctl" title="자동 제어" widgetKey="ops-control.status" panel="control" eventId={eventId} status={badge} fold={{ name: foldName, keyValue: badge }}>
      <ul className="col t-xs" style={{ gap: 6 }}>
        <Line label="지금 동시 예매 인원 한도">{typeof control.targetNow === 'number' ? `${fmt(control.targetNow)}명` : '—'}</Line>
        {control.pausedUntil ? (
          <Line label="다시 들일지 확인하기까지">
            <PauseRemaining until={control.pausedUntil} />
          </Line>
        ) : null}
        {control.since ? <Line label="입력 없음 시작">{kst(control.since)}</Line> : null}
        {missing ? <Line label="없는 입력">{missing}</Line> : null}
        {control.budgetHoldAt ? <Line label="허용 실패 소진으로 낮춤">{kst(control.budgetHoldAt)}</Line> : null}
        <Line label="읽은 시각">{control.updatedAt ? kst(control.updatedAt) : '—'}</Line>
      </ul>
    </LiveFrame>
  );
}
