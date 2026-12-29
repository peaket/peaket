// SCR-030 오른쪽 작성 판: 고른 명령의 단계 줄, 양식, 미리보기(d5 §7.3 ApprovalStepper ①~③).
import { Stepper } from '@peaket/ds/Stepper';
import { DryRunPanel, typeLabel } from '@/entities/command';
import { StaffName } from '@/features/staff-name';
import type { CommandLock } from '../model/applied-commands';
import { COMMAND_NAMES, commandAvailability, type CommandDraft, type ConsoleLayoutKind, type ConsoleRole } from '../model/command-form';
import { composeSteps } from '../model/steps';
import type { Compose, Preview } from '../model/use-compose';
import { CommandForm } from './connected/CommandForm';
import { CommandGuide } from './connected/CommandGuide';

/** 해제 갈래의 결제사 흉내 서버(SIMULATOR)는 local·ci만 받는다(openapi Command.params 설명). 루프백 관제 API에 붙은 빌드에서만 고르게 한다(서버가 다시 막는다) */
const SIMULATOR_ALLOWED = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/.test(__OPS_API_ORIGIN__);

function PreviewBox({ preview, onRetry }: { preview: Preview; onRetry(): void }) {
  return (
    <section className="cmd-preview" aria-labelledby="h-preview">
      <h3 className="t-sm fw-b" id="h-preview">
        미리보기
      </h3>
      {preview.kind === 'none' ? <p className="t-sm muted">칸을 모두 채우면 무엇이 바뀌는지 보내기 전에 보입니다.</p> : null}
      {preview.kind === 'loading' ? (
        <p className="t-sm muted" role="status">
          지금 상태로 계산하는 중…
        </p>
      ) : null}
      {preview.kind === 'failed' ? (
        <div className="col" style={{ gap: 8 }}>
          <p className="error-msg" role="alert">
            {preview.message}
          </p>
          <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={onRetry}>
            미리보기 다시 받기
          </button>
        </div>
      ) : null}
      {preview.kind === 'ready' ? <DryRunPanel view={preview.view} /> : null}
    </section>
  );
}

/** 같은 회차·같은 유형 명령이 진행 중이라는 알림(d5 §7.3 '잠금 표시') */
function LockBanner({ lock, onOpen }: { lock: CommandLock; onOpen(commandId: string): void }) {
  const { type, state, requestedBy, commandId } = lock.row;
  const what = state === 'REVERT_PENDING' ? `${typeLabel(type)} 되돌리기` : typeLabel(type);
  const doing = state === 'PENDING_APPROVAL' || state === 'REVERT_PENDING' ? '승인 대기 중' : '전파 중';
  return (
    <div className="banner banner-warning" role="status">
      <i className="ic ic-lock" aria-hidden="true" />
      <div className="banner-body t-sm">
        같은 대상에 낸 명령({what})이 {doing}입니다
        {requestedBy.adminAccountId ? (
          <>
            (요청자 <StaffName accountId={requestedBy.adminAccountId} />)
          </>
        ) : null}
        {lock.isBlocking ? '. 그 명령이 끝난 뒤에 새로 낼 수 있습니다' : ''}
      </div>
      <button className="btn btn-outline btn-sm" type="button" onClick={() => onOpen(commandId)}>
        그 명령 보기
      </button>
    </div>
  );
}

export interface ComposePanelProps {
  draft: CommandDraft;
  compose: Compose;
  role: ConsoleRole;
  layout: ConsoleLayoutKind;
  busy: boolean;
  lock: CommandLock | null;
  currentTarget: number | undefined;
  onOpen(commandId: string): void;
  onChooseEvent(eventId: string): void;
}

export function ComposePanel({ draft, compose, role, layout, busy, lock, currentTarget, onOpen, onChooseEvent }: ComposePanelProps) {
  const { preview, error } = compose;
  const { steps, current } = composeSteps(draft, preview.kind === 'ready' ? preview.view : null);
  const availability = lock?.isBlocking ? { canRequest: false, reason: '같은 명령이 진행 중입니다' } : commandAvailability({ role, layout, kind: draft.kind });
  return (
    <section className="widget" aria-labelledby="h-form">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-form">
          {COMMAND_NAMES[draft.kind]} 작성
        </h2>
        <button className="actions btn btn-ghost btn-sm" type="button" disabled={busy} onClick={compose.close}>
          그만두기
        </button>
      </div>
      <div className="widget-body cmd-panel">
        <CommandGuide kind={draft.kind} />
        <Stepper steps={steps} current={current} label="명령 작성 단계" />
        {lock ? <LockBanner lock={lock} onOpen={onOpen} /> : null}
        <CommandForm
          draft={draft}
          onChange={compose.change}
          onChooseEvent={onChooseEvent}
          availability={availability}
          busy={busy}
          allowSimulator={SIMULATOR_ALLOWED}
          currentTarget={currentTarget}
          error={error}
          onSubmit={() => (draft.kind === 'KILL_SWITCH' ? compose.confirm() : void compose.send(draft))}
        >
          <PreviewBox preview={preview} onRetry={compose.retryPreview} />
        </CommandForm>
      </div>
    </section>
  );
}
