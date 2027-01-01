// 입장 일시정지가 왜 아직 풀리지 않았는지(ADR-0721). 명령 상세와 연장 창이 함께 쓴다.
import type { CommandReleaseHold } from '@peaket/api-client/model';
import { kstDateTime } from '@/shared/lib/kst';
import { pauseHoldReasons } from '../model/pause-hold';

export function PauseHoldReasons({ hold }: { hold: CommandReleaseHold }) {
  return (
    <div className="col t-sm" style={{ gap: 4 }}>
      <p>{kstDateTime(hold.since)}에 끝날 예정이었지만 정상으로 보이지 않아 멈춘 채로 두었습니다.</p>
      <ul className="cmd-facts">
        {pauseHoldReasons(hold.problems).map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      <p className="t-xs muted">30초마다 다시 확인해 모두 정상이면 저절로 다시 들입니다. 확인했다면 기다리지 않고 바로 풀 수 있습니다.</p>
    </div>
  );
}
