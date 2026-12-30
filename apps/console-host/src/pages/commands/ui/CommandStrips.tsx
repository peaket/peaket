// SCR-030 화면 위 줄: 걸린 자동 조치와, 고른 명령 4·5의 효과(F-03-7, ADR-0678 결정 2).
import { useEffect } from 'react';
import { useLiveHost } from '@/shared/model/live-host';
import { autoActionView } from '../model/auto-actions';
import type { CommandDetail } from '../model/command-actions';
import { EFFECT_REFRESH_MS, isWatchingEffect } from '../model/command-effects';
import { useNow } from '../model/use-now';
import { AutoActionStrip, EffectStrip } from './connected/CommandExtras';

export interface CommandStripsProps {
  detail: CommandDetail | null;
  /** 고른 명령을 다시 읽는다 */
  onRefresh: () => void;
}

export function CommandStrips({ detail, onRefresh }: CommandStripsProps) {
  const liveAutoActions = useLiveHost((s) => s.autoActions);
  const isWatching = isWatchingEffect(detail, Date.now());
  const nowMs = useNow(liveAutoActions.length > 0 || isWatching);
  useEffect(() => {
    if (!isWatching) return;
    const timer = setInterval(onRefresh, EFFECT_REFRESH_MS);
    return () => clearInterval(timer);
  }, [isWatching, onRefresh]);
  const { stuck, recentlyCleared } = autoActionView(liveAutoActions, nowMs);
  return (
    <>
      <AutoActionStrip stuck={stuck} recentlyCleared={recentlyCleared} />
      {isWatching && detail?.effect !== undefined ? <EffectStrip type={detail?.type} effect={detail.effect} /> : null}
    </>
  );
}
