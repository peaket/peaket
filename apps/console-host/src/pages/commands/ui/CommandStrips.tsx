// SCR-030 화면 위 줄: 걸린 자동 조치와, 고른 명령 4·5의 효과(F-03-7).
import { useLiveHost } from '@/shared/model/live-host';
import { autoActionView } from '../model/auto-actions';
import type { CommandDetail } from '../model/command-actions';
import { effectRowOf } from '../model/command-effects';
import { useNow } from '../model/use-now';
import { AutoActionStrip, EffectStrip } from './connected/CommandExtras';

function effectRowsOf(detail: CommandDetail | null, nowMs: number) {
  if (!detail || (detail.type !== 'BLOCK_ASN_IP' && detail.type !== 'BOT_LEVEL')) return [];
  const row = effectRowOf({ type: detail.type, ackedAt: detail.ackedAt ?? null, nowMs });
  return row ? [{ type: detail.type, row }] : [];
}

export function CommandStrips({ detail }: { detail: CommandDetail | null }) {
  const liveAutoActions = useLiveHost((s) => s.autoActions);
  const nowMs = useNow(liveAutoActions.length > 0);
  const { stuck, recentlyCleared } = autoActionView(liveAutoActions, nowMs);
  return (
    <>
      <AutoActionStrip stuck={stuck} recentlyCleared={recentlyCleared} />
      <EffectStrip rows={effectRowsOf(detail, nowMs)} />
    </>
  );
}
