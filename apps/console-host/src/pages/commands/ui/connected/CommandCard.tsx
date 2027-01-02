// 명령 상세(d5 §7.3 CMP-036 상태 표). 상세(REST)와 카드 상태(card-state.ts)로 그린다.
// 승인자는 요청자·대상·값·사유·미리보기를 줄이지 않고 모두 보고, 단추 바로 위에서 무엇을 승인하는지 한 줄로 다시 읽는다(d5 §3.9).
// 설정형 명령은 ack 대신 적용 확인(applyStatus)마다 다른 배지 글·줄을 그린다(F-02-5 잔여 2026-12-03, 글은 model/card-state.ts applyStatusView).
// 모든 값은 글자로만 그린다(ASVS v5.0.0-1.2.1).
import type { ReactNode } from 'react';
import { Badge } from '@peaket/ds/Badge';
import { Stepper } from '@peaket/ds/Stepper';
import { CommandParams, commandTitleOf, dryRunView, DryRunPanel, PauseHoldReasons, paramRowsOf, roleLabel, stateLabel, stateTone, typeLabel } from '@/entities/command';
import { EventName } from '@/features/event-picker';
import { StaffName } from '@/features/staff-name';
import { kstDateTime, kstExact } from '@/shared/lib/kst';
import { formatRemaining } from '../../lib/remaining';
import { approvalBlockOf, retryAvailability, revertAvailability, type CommandDetail } from '../../model/command-actions';
import type { ConsoleLayoutKind, ConsoleRole } from '../../model/command-form';
import type { ApplyView, CardState } from '../../model/card-state';
import { failureText } from '../../model/failure-text';
import { commandSteps } from '../../model/steps';
import { revertButtonLabel } from './RevertDialog';
import { RunbookLine } from './RunbookLine';

export interface CommandCardProps {
  detail: CommandDetail;
  state: CardState;
  role: ConsoleRole;
  layout?: ConsoleLayoutKind;
  myAccountId?: string | null;
  busy?: boolean;
  onApprove: () => void;
  onReject: () => void;
  onRetry: () => void;
  onRevert: () => void;
  /** 입장 일시정지 10분 연장(명령 2) */
  onExtend?: () => void;
  /** 명령 3·11의 사후 검토 보고서 열기(있을 때만 단추를 그린다) */
  onPostReview?: () => void;
  /** 반려 사유 칸(열렸을 때) */
  children?: ReactNode;
}

const remainingText = (ms: number | undefined): string => (ms !== undefined ? ` · 남은 시간 ${formatRemaining(ms)}` : '');

/** 적용 확인 한 줄(설정형 명령). 배지 글과 줄 글이 값마다 달라 색 없이도 나뉜다. 안 됨은 알림, 나머지는 상태 알림 */
function ApplyLine({ apply }: { apply: ApplyView }) {
  const counts = typeof apply.acked === 'number' && typeof apply.target === 'number' && apply.target > 0 ? `적용 판에 닿은 파드 ${apply.acked}/${apply.target}` : null;
  const unconfirmed = apply.kind === 'apply-unconfirmed';
  return (
    <div className="col" style={{ gap: 4 }}>
      <p className="t-sm" role={unconfirmed ? 'alert' : 'status'} style={unconfirmed ? { color: 'var(--danger)' } : undefined}>
        {apply.label}
        {unconfirmed && apply.behindCount !== undefined ? ` · 판에 못 미친 파드 ${apply.behindCount}개` : ''}
        {counts ? ` · ${counts}` : ''}
      </p>
      {unconfirmed && apply.behind.length > 0 ? (
        <ul className="cmd-facts">
          {apply.behind.map((b, i) => (
            <li key={`${b.pod}-${i}`}>
              {b.pod} · {b.version === null ? '판 없음(설정을 받지 못함)' : `판 ${b.version}`}
            </li>
          ))}
        </ul>
      ) : null}
      {apply.note ? <p className="t-xs muted">{apply.note}</p> : null}
    </div>
  );
}

const ackText = (s: CardState): string => (typeof s.acked === 'number' && typeof s.target === 'number' ? ` · ack ${s.acked}/${s.target}` : '');

/** 지금 상태 한 줄(d5 CMP-036 상태 표의 글) */
function StateLine({ detail, state }: { detail: CommandDetail; state: CardState }) {
  const unacked = state.unacked?.join(', ');
  switch (state.kind) {
    case 'pending-approval':
      return <p className="t-sm">두 번째 승인을 기다리는 중{remainingText(state.remainingMs)}</p>;
    case 'revert-pending':
      return <p className="t-sm">재개 승인을 기다립니다{remainingText(state.remainingMs)}</p>;
    case 'rejected':
      return <p className="t-sm">거부되었거나 승인 대기 10분이 지나 취소되었습니다</p>;
    case 'propagating':
      return <p className="t-sm">전파 중{ackText(state)}</p>;
    case 'propagating-delayed':
      return (
        <div className="col" style={{ gap: 4 }}>
          <p className="t-sm" role="status" style={{ color: 'var(--warning)' }}>
            전파가 늦어지고 있습니다{ackText(state)}
          </p>
          <p className="t-xs muted">{unacked ? `아직 적용을 알리지 않은 곳: ${unacked}. ` : ''}10초가 지나면 실패로 알리고 다시 보내기와 비상 런북을 안내합니다</p>
        </div>
      );
    case 'failed':
      return (
        <div className="col" style={{ gap: 4 }}>
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            전파에 실패했습니다{ackText(state)}
          </p>
          {unacked ? <p className="t-xs muted">적용을 알리지 않은 곳: {unacked}</p> : null}
        </div>
      );
    case 'acked':
      if (detail.releaseHold) return <PauseHoldReasons hold={detail.releaseHold} />;
      return (
        <p className="t-sm">
          적용 확인{ackText(state)}
          {detail.expiresAt ? ` · ${kstDateTime(detail.expiresAt)}에 ${detail.type === 'ADMISSION_PAUSE' ? '정상이면' : '자동으로'} 풀립니다` : ''}
        </p>
      );
    case 'reverted':
    case 'auto-expired':
      return (
        <div className="col" style={{ gap: 4 }}>
          <p className="t-sm">{state.kind === 'reverted' ? '되돌림 · 이전 상태로 돌아갔습니다' : '자동 만료 · 정한 시간이 지나 풀렸습니다'}</p>
          {state.apply ? <ApplyLine apply={state.apply} /> : null}
        </div>
      );
    case 'done':
      return <p className="t-sm">{stateLabel(detail.state ?? '')}</p>;
    default:
      return state.apply ? <ApplyLine apply={state.apply} /> : null;
  }
}

/** 사후 검토 보고서 할 일(명령 3·11) */
function PostReviewBanner({ detail, role, onOpen }: { detail: CommandDetail; role: ConsoleRole; onOpen: (() => void) | undefined }) {
  if ((detail.type !== 'KILL_SWITCH' && detail.type !== 'AUTOMATION_STOP') || !detail.postReviewDueAt) return null;
  return (
    <div className="banner banner-warning" role="status">
      <div className="banner-body t-sm">
        {detail.type === 'KILL_SWITCH' ? '판매 일시정지를 1인 실행으로 걸었습니다' : '입장 제어 자동화를 1인 긴급 실행으로 멈췄습니다'}. {kstDateTime(detail.postReviewDueAt)}까지 사후 검토 보고서를 써야 합니다
      </div>
      {onOpen ? (
        <button className="btn btn-outline btn-sm" type="button" onClick={onOpen}>
          {role === 'commander' ? '보고서 쓰기' : '사후 검토 보기'}
        </button>
      ) : null}
    </div>
  );
}

function CommandFacts({ detail }: { detail: CommandDetail }) {
  const { requestedBy, approvals = [], lastError } = detail;
  return (
    <dl className="cmd-kv">
      <CommandParams rows={paramRowsOf(detail)} renderEvent={(id) => <EventName eventId={id} />} />
      <dt>사유</dt>
      <dd className="cmd-text">{detail.reason}</dd>
      <dt>요청</dt>
      <dd>
        {requestedBy?.adminAccountId ? (
          <>
            {requestedBy.displayName || <StaffName accountId={requestedBy.adminAccountId} />} · {roleLabel(requestedBy.role)}
          </>
        ) : (
          roleLabel(requestedBy?.role)
        )}
      </dd>
      <dt>요청 시각</dt>
      <dd>{kstExact(detail.createdAt)}</dd>
      {approvals.length > 0 ? (
        <>
          <dt>승인·반려한 사람</dt>
          <dd>
            {approvals.map((id, i) => (
              <span key={id || i}>
                {i > 0 ? ', ' : ''}
                <StaffName accountId={id} />
              </span>
            ))}
          </dd>
        </>
      ) : null}
      {lastError ? (
        <>
          <dt>마지막 실패</dt>
          <dd>{failureText(lastError)}</dd>
        </>
      ) : null}
    </dl>
  );
}

/** 단추 바로 위에서 무엇을 승인하는지 다시 적는다(예: "판매 재개 · 전체 회차 · 요청 수진") */
function ApprovalSummary({ detail, isRevert }: { detail: CommandDetail; isRevert: boolean }) {
  const title = !isRevert ? commandTitleOf(detail) : detail.type === 'KILL_SWITCH' ? '판매 재개' : detail.type === 'AUTOMATION_STOP' ? '자동화 재개' : `${typeLabel(detail.type ?? '')} 되돌리기`;
  return (
    <p className="cmd-summary">
      <strong>{title}</strong>
      {paramRowsOf(detail).map(({ label, value, eventIds }) => (
        <span key={label}>
          {' · '}
          {eventIds
            ? eventIds.map((id) => (
                <span key={id}>
                  <EventName eventId={id} />{' '}
                </span>
              ))
            : `${label} ${value}`}
        </span>
      ))}
      {/* 되돌리기를 요청한 사람은 서버가 주지 않는다. 처음 요청한 사람을 그 자리에 적지 않는다 */}
      {!isRevert && detail.requestedBy?.adminAccountId ? (
        <>
          {' · 요청 '}
          {detail.requestedBy.displayName || <StaffName accountId={detail.requestedBy.adminAccountId} />}
        </>
      ) : null}
    </p>
  );
}

export function CommandCard({ detail, state, role, layout = 'desktop', myAccountId = null, busy = false, onApprove, onReject, onRetry, onRevert, onExtend, onPostReview, children }: CommandCardProps) {
  const dryRun = detail.dryRun ? dryRunView(detail.dryRun) : null;
  const steps = commandSteps(detail.type ?? '', dryRun, state);
  const isRevert = state.kind === 'revert-pending';
  const isWaiting = isRevert || state.kind === 'pending-approval';
  const approvalBlock = isWaiting ? approvalBlockOf(detail, { role, myAccountId }) : null;
  const canRevert = detail.state === 'ACKED' && revertAvailability({ role, layout, type: detail.type, params: detail.params ?? null }).canRequest;
  const canRetry = state.kind === 'failed' && retryAvailability({ role, layout, type: detail.type }).canRequest;

  /** 차단이 사람을 막고 있을 수 있으면 되돌리기를 내용보다 앞에 둔다(d5 §7.3 '명령 4·5 효과 줄') */
  const isBlockingPeople = detail.effect?.isBlockingPeople === true;
  const actions =
    canRevert || canRetry ? (
        <div className="row wrap" style={{ gap: 8 }}>
          {canRetry ? (
            <button className="btn btn-primary" type="button" disabled={busy} onClick={onRetry}>
              다시 시도
            </button>
          ) : null}
          {canRevert && detail.type === 'ADMISSION_PAUSE' && onExtend ? (
            <button className="btn btn-primary" type="button" disabled={busy} onClick={onExtend}>
              10분 연장
            </button>
          ) : null}
          {canRevert ? (
            <button className="btn btn-outline" type="button" disabled={busy} onClick={onRevert}>
              {revertButtonLabel(detail)}
            </button>
          ) : null}
        </div>
    ) : null;

  return (
    <article className="col" style={{ gap: 16 }} aria-label={`명령 ${commandTitleOf(detail)}`}>
      <div className="row between" style={{ gap: 8 }}>
        <h3 className="t-md fw-b">{commandTitleOf(detail)}</h3>
        {/* 설정형 명령의 실행·ACKED는 ack가 아니라서 서버 상태 글('적용 확인') 대신 적용 확인 배지를 단다(계획 F-02-5 잔여 [가정] 1) */}
        {state.apply && state.kind === state.apply.kind ? <Badge tone={state.apply.tone}>{state.apply.label}</Badge> : <Badge tone={stateTone(detail.state ?? '')}>{stateLabel(detail.state ?? '')}</Badge>}
      </div>
      {steps ? <Stepper steps={steps.steps} current={steps.current} label="명령 진행 단계" /> : null}
      <PostReviewBanner detail={detail} role={role} onOpen={onPostReview} />
      <StateLine detail={detail} state={state} />
      {isBlockingPeople ? actions : null}
      {state.kind === 'failed' && detail.runbookCommand ? <RunbookLine command={detail.runbookCommand} /> : null}
      <CommandFacts detail={detail} />
      {dryRun ? (
        <details className="cmd-preview" open={isWaiting || undefined}>
          <summary className="t-sm fw-b">접수 때 본 미리보기</summary>
          <DryRunPanel view={dryRun} />
        </details>
      ) : null}
      {isWaiting ? (
        <div className="cmd-decision">
          <ApprovalSummary detail={detail} isRevert={isRevert} />
          {approvalBlock === null ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <button className="btn btn-primary" type="button" disabled={busy} onClick={onApprove}>
                {isRevert ? '재개 승인' : '승인'}
              </button>
              <button className="btn btn-outline" type="button" disabled={busy} onClick={onReject}>
                반려
              </button>
            </div>
          ) : (
            <p className="t-sm muted">{approvalBlock}</p>
          )}
          {children}
        </div>
      ) : null}
      {isBlockingPeople ? null : actions}
    </article>
  );
}
