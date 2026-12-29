// 명령 작성 판의 양식(d5 §7.3 ApprovalStepper ①~③): 사유 → 대상과 값 → 미리보기 → 보내기.
// 막히면 단추는 aria-disabled(초점은 받음, disabled 없음)이고 까닭이 늘 보이며 aria-describedby로 잇는다(d5 CMP-036 disabled).
// 막힌 단추를 눌러도 onSubmit을 부르지 않는다(요청 0). 명령 3은 단추 뒤의 확인 창이 사유를 다시 받으므로 사유 없이도 누를 수 있다.
import type { FormEvent, ReactNode } from 'react';
import { missingOf, type Availability, type CommandDraft, type CommandKind } from '../../model/command-form';
import { CommandFields } from './CommandFields';

export interface CommandFormProps {
  draft: CommandDraft;
  onChange: (next: CommandDraft) => void;
  /** 대상 회차를 골랐다 */
  onChooseEvent: (eventId: string) => void;
  availability: Availability;
  /** 막혔거나 모자란 칸이 있으면 부르지 않는다 */
  onSubmit?: () => void;
  /** 보내는 중 */
  busy?: boolean;
  allowSimulator?: boolean;
  currentTarget?: number | undefined;
  /** 접수하지 못한 까닭 */
  error?: string | null;
  /** 미리보기 */
  children?: ReactNode;
}

const REASON_MAX = 2000;
const SUBMIT_LABELS: Partial<Record<CommandKind, string>> = {
  KILL_SWITCH: '! 판매를 전면 중단합니다',
  AUTOMATION_STOP: '자동화 정지',
  PG_FALLBACK: '전환 요청',
  PG_ENTRY_RELEASE: '다시 인증하고 열기',
  BOT_LEVEL: '승인 요청',
  ENTRY_DEGRADED: '전환 요청',
  STATE_DEGRADED: '전환 요청',
  STATE_MIRROR_FIXED: '전환 요청',
  SOLD_OUT_STATIC: '전환 요청',
  LOBBY_BANNER: '대기실 공지 보내기',
};
const isStopping = (kind: CommandKind): boolean => kind === 'KILL_SWITCH' || kind === 'AUTOMATION_STOP';

export function CommandForm({ draft, onChange, onChooseEvent, availability, onSubmit, busy = false, allowSimulator = false, currentTarget, error = null, children }: CommandFormProps) {
  const missing = missingOf(draft).filter((what) => !(draft.kind === 'KILL_SWITCH' && what === '사유'));
  const blockReason = availability.canRequest ? (missing.length > 0 ? `아직 채우지 않은 칸: ${missing.join(', ')}` : null) : (availability.reason ?? '지금은 낼 수 없는 명령입니다');
  const isBlocked = blockReason !== null || busy;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!isBlocked) onSubmit?.();
  };
  return (
    <form className="col" style={{ gap: 16 }} onSubmit={submit}>
      <label className="field" htmlFor="cmd-form-reason">
        <span className="label">사유(필수)</span>
        <textarea id="cmd-form-reason" className="textarea" rows={3} maxLength={REASON_MAX} value={draft.reason} onChange={(e) => onChange({ ...draft, reason: e.currentTarget.value })} />
        <span className="hint">
          {draft.reason.length.toLocaleString('ko-KR')}/{REASON_MAX.toLocaleString('ko-KR')}자 · 승인하는 사람에게 그대로 보이고 감사 로그에 남습니다
        </span>
      </label>
      <CommandFields draft={draft} onChange={onChange} onChooseEvent={onChooseEvent} currentTarget={currentTarget} allowSimulator={allowSimulator} />
      {children}
      {error ? (
        <p className="error-msg" role="alert">
          {error}
        </p>
      ) : null}
      <div className="row wrap" style={{ gap: 12 }}>
        <button className={isStopping(draft.kind) ? 'btn btn-danger' : 'btn btn-primary'} type="submit" aria-disabled={isBlocked ? 'true' : undefined} aria-describedby={blockReason ? 'cmd-form-block-reason' : undefined}>
          {busy ? '보내는 중…' : (SUBMIT_LABELS[draft.kind] ?? '보내기')}
        </button>
        {blockReason ? (
          <span className="hint" id="cmd-form-block-reason">
            {blockReason}
          </span>
        ) : null}
      </div>
    </form>
  );
}
