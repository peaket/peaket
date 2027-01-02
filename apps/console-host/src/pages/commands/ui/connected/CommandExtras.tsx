// 명령 화면 위 줄의 효과 줄·걸린 자동 조치와 자동 조절 복귀 안내(F-03-7).
// 보일 값이 없는 줄은 그리지 않는다(d5 §7.2 '걸린 것도 최근 풀린 것도 없으면 위젯을 그리지 않는다').
import { Overlay } from '@/shared/ui/Overlay';
import type { CommandEffect } from '@peaket/api-client/model';
import { effectLines, effectName } from '../../model/command-effects';
import type { AutoActionRow } from '../../model/auto-actions';

export interface EffectStripProps {
  type: string | undefined;
  /** 지표를 읽지 못했으면 null */
  effect: CommandEffect | null;
  /** 그 명령을 연다. 이미 열려 있으면 null */
  onOpen: (() => void) | null;
}

export function EffectStrip({ type, effect, onOpen }: EffectStripProps) {
  const isWarning = effect?.isBlockingPeople === true;
  return (
    <section className={isWarning ? 'banner banner-warning' : 'banner banner-info'} role="status" aria-label="건 명령의 효과">
      <div className="banner-body col" style={{ gap: 4 }}>
        <strong className="t-sm">{effectName(type)}의 효과(걸기 전 5분 → 건 뒤)</strong>
        {isWarning ? <span className="t-sm fw-b">차단이 사람을 막고 있을 수 있습니다. 통과율과 이의 제기를 보고 이 명령을 되돌릴지 정해 주세요.</span> : null}
        {effect ? (
          effectLines(effect).map(({ label, before, after }) => (
            <span key={label} className="t-xs">
              {label} {before} → {after}
            </span>
          ))
        ) : (
          <span className="t-xs">지금은 효과를 읽지 못했습니다. 0이라는 뜻이 아닙니다.</span>
        )}
        <span className="t-xs muted">모든 공연을 합친 값입니다.{type === 'BLOCK_ASN_IP' ? ' 막은 요청은 서버에 오기 전에 끊겨 이 숫자에 없습니다.' : ''}</span>
      </div>
      {onOpen ? (
        <button className={isWarning ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'} type="button" onClick={onOpen}>
          {isWarning ? '명령 열고 되돌리기' : '명령 열기'}
        </button>
      ) : null}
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
