// SCR-030 화면 위 줄: 걸린 자동 조치와, 방금 건 명령 4·5의 효과(F-03-7, ADR-0678 결정 2).
import { useLiveHost } from '@/shared/model/live-host';
import { autoActionView } from '../model/auto-actions';
import type { CommandRow } from '../model/commands';
import { useNow } from '../model/use-now';
import { useWatchedEffects } from '../model/use-watched-effects';
import { AutoActionStrip, EffectStrip } from './connected/CommandExtras';

export interface CommandStripsProps {
  /** 적용 중이거나 진행 중인 명령 */
  rows: readonly CommandRow[];
  canReadDetail: boolean;
  /** 지금 열어 둔 명령. 그 명령의 줄에는 여는 단추를 두지 않는다 */
  openedId: string | null;
  onOpen(commandId: string): void;
}

export function CommandStrips({ rows, canReadDetail, openedId, onOpen }: CommandStripsProps) {
  const liveAutoActions = useLiveHost((s) => s.autoActions);
  const watched = useWatchedEffects(rows, canReadDetail);
  const nowMs = useNow(liveAutoActions.length > 0);
  const { stuck, recentlyCleared } = autoActionView(liveAutoActions, nowMs);
  return (
    <>
      <AutoActionStrip stuck={stuck} recentlyCleared={recentlyCleared} />
      {watched.map(({ commandId, type, effect }) => (
        <EffectStrip key={commandId} type={type} effect={effect ?? null} onOpen={commandId && commandId !== openedId ? () => onOpen(commandId) : null} />
      ))}
    </>
  );
}
