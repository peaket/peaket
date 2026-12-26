// SCR-030 화면 위 줄: 걸린 자동 조치와, 고른 명령 4·5의 효과(F-03-7).
import { useLiveHost } from '@/shared/model/live-host';
import { autoActionView } from '../model/auto-actions';
import type { CommandDetail } from '../model/command-actions';
import { effectRowOf } from '../model/command-effects';
import { AutoActionStrip, EffectStrip } from './connected/CommandExtras';

function effectRowsOf(detail: CommandDetail | null, nowMs: number) {
  if (!detail || (detail.type !== 'BLOCK_ASN_IP' && detail.type !== 'BOT_LEVEL')) return [];
  const row = effectRowOf({ type: detail.type, ackedAt: (detail as { ackedAt?: string | null }).ackedAt ?? null, nowMs });
  return row ? [{ type: detail.type, row }] : [];
}

export function CommandStrips({ detail, nowMs }: { detail: CommandDetail | null; nowMs: number }) {
  const liveAutoActions = useLiveHost((s) => s.autoActions);
  const autoView = autoActionView(liveAutoActions, nowMs);
  return (
    <div className="col" style={{ gap: 8, marginTop: 12 }}>
      <AutoActionStrip stuck={autoView.stuck} recentlyCleared={autoView.recentlyCleared} unavailable={autoView.unavailable} message={autoView.message} />
      <EffectStrip rows={effectRowsOf(detail, nowMs)} />
    </div>
  );
}
