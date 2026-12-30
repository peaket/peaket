// 명령 화면 위 줄의 효과 줄·걸린 자동 조치와 자동 조절 복귀 안내(F-03-7).
// 보일 값이 없는 줄은 그리지 않는다(d5 §7.2 '걸린 것도 최근 풀린 것도 없으면 위젯을 그리지 않는다').
import { Overlay } from '@/shared/ui/Overlay';
import type { EffectRow } from '../../model/command-effects';
import type { AutoActionRow } from '../../model/auto-actions';

const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;

export function EffectStrip({ rows }: { rows: readonly { type: string; row: EffectRow }[] }) {
  const measured = rows.filter((r) => r.row.visible && r.row.kind === 'measured');
  if (measured.length === 0) return null;
  return (
    <section className="banner banner-info" role="status" aria-label="적용 중 명령 효과">
      <div className="banner-body col" style={{ gap: 4 }}>
        <strong className="t-sm">적용 중 명령 효과(실행 전 5분 → 지금)</strong>
        {measured.map(({ type, row }) => (
          <span key={type} className="t-xs">
            {type === 'BLOCK_ASN_IP' ? '대역 차단' : '봇 판정 강도'} · 차단 비율 {pct(row.blockedRatio!.before)} → {pct(row.blockedRatio!.after)} · 추가 검증 통과율 {pct(row.passRate!.before)} → {pct(row.passRate!.after)} · 이의 제기{' '}
            {row.objections!.before} → {row.objections!.after}건
            {row.warn ? ' · 차단이 사람을 막고 있을 수 있습니다' : ''}
          </span>
        ))}
      </div>
    </section>
  );
}

export function AutoActionStrip({ stuck, recentlyCleared }: { stuck: readonly AutoActionRow[]; recentlyCleared: readonly AutoActionRow[] }) {
  if (stuck.length === 0 && recentlyCleared.length === 0) return null;
  return (
    <section className="banner banner-warning" role="status" aria-label="걸린 자동 조치">
      <i className="ic ic-bolt" aria-hidden="true" />
      <div className="banner-body col" style={{ gap: 4 }}>
        <strong className="t-sm">걸린 자동 조치 {stuck.length}건</strong>
        {stuck.map((a) => (
          <span key={`${a.name}:${a.target}`} className="t-xs">
            {a.name}
            {a.target ? ` · ${a.target}` : ''}
            {a.progress ? ` · ${Math.round(a.progress.ratio * 100)}%(남은 ${Math.round(a.progress.remainingMs / 1000)}초)` : ''}
            {' · '}끝내는 조건: {a.endCondition}
          </span>
        ))}
        {recentlyCleared.length > 0 ? <span className="t-xs muted">최근 풀림: {recentlyCleared.map((a) => a.name).join(', ')}</span> : null}
      </div>
    </section>
  );
}

export interface AutoResumeDialogProps {
  /** 이 사람이 명령 1을 낼 수 없으면(viewer·휴대폰) 없다 */
  onSetTarget: (() => void) | null;
  onClose(): void;
}

export function AutoResumeDialog({ onSetTarget, onClose }: AutoResumeDialogProps) {
  return (
    <Overlay onClose={onClose}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="auto-resume-h" aria-describedby="auto-resume-d" style={{ maxWidth: 480 }}>
        <h2 className="dialog-title" id="auto-resume-h">
          자동 제어가 지표를 다시 읽습니다
        </h2>
        <p className="t-sm" id="auto-resume-d">
          지표가 돌아왔지만 동시 예매 인원은 저절로 다시 오르지 않습니다. 대시보드에서 상태를 확인한 뒤, 사람을 더 들이려면 [동시 예매 인원] 명령으로 목표를 직접 정해 주세요.
          {onSetTarget ? '' : ' 목표는 운영자 이상이 태블릿이나 데스크톱에서 정합니다.'}
        </p>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose}>
            닫기
          </button>
          {onSetTarget ? (
            <button className="btn btn-primary" type="button" onClick={onSetTarget}>
              동시 예매 인원 정하기
            </button>
          ) : null}
        </div>
      </div>
    </Overlay>
  );
}
