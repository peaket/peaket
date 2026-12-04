// 명령 카드(d5 §7.3 CMP-036 상태 표). 상세(REST)와 카드 상태(card-state.ts)로 그린다. props만으로 그린다.
// 승인 대기(남은 시간)·전파 중·전파 지연(ack 못 한 대상)·실패와 [다시 시도]·적용 확인·재개 승인 대기·되돌림·자동 만료.
// 설정형 명령은 ack 대신 적용 확인(applyStatus)마다 다른 배지 글·줄을 그린다(F-02-5 잔여 2026-12-03, 글은 model/card-state.ts applyStatusView).
// 승인자도 접수 때 남긴 dry-run을 그대로 본다(d2 §3.5). 실패하면 런북 CLI 한 줄(C-T7 ③, runbook.ts)도 보인다. 모든 값은 글자로만 그린다(ASVS v5.0.0-1.2.1).
import type { ReactNode } from 'react';
import { Badge } from '@peaket/ds/Badge';
import { formatKstDateTime, stateLabel, stateTone, typeLabel, type CommandStateValue } from '../../model/commands';
import { revertAvailability, type CommandDetail } from '../../model/command-actions';
import type { ConsoleLayoutKind, ConsoleRole } from '../../model/command-form';
import type { ApplyView, CardState } from '../../model/card-state';
import { dryRunView } from '../../model/dry-run';
import { runbookLineOf } from '../../model/runbook';
import { DryRunPanel } from './DryRunPanel';

export interface CommandCardProps {
  detail: CommandDetail & { postReviewDueAt?: string | null; delivery?: unknown };
  state: CardState;
  role: ConsoleRole;
  layout?: ConsoleLayoutKind;
  busy?: boolean;
  onApprove: () => void;
  onReject: () => void;
  onRetry: () => void;
  onRevert: () => void;
  /** 명령 3·11의 사후 검토 보고서 열기(있을 때만 단추를 그린다) */
  onPostReview?: () => void;
}

/** 남은 시간 m:ss(올림, 9:41) */
export function formatRemaining(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 카드 이름: 명령 6의 결제 갈래는 '대체 결제사 전환', 해제 갈래는 '새 결제 진입 정지 열기' */
export function cardTitle(d: Pick<CommandDetail, 'type' | 'params'>): string {
  const mode = (d.params as { mode?: unknown } | undefined)?.mode;
  if (d.type === 'DEGRADED_MODE' && mode === 'PAYMENT_PG_FALLBACK') return '대체 결제사 전환';
  if (d.type === 'DEGRADED_MODE' && mode === 'PAYMENT_ENTRY_RELEASE') return '새 결제 진입 정지 열기';
  return typeLabel(d.type ?? '');
}

function revertLabel(type: string | undefined): string {
  if (type === 'KILL_SWITCH') return '판매 재개 요청';
  if (type === 'DEGRADED_MODE') return 'Degraded 모두 해제';
  if (type === 'ADMISSION_TARGET') return '자동 조절로 되돌리기';
  return '되돌리기';
}

/** 적용 확인 한 줄(설정형 명령). 배지 글과 줄 글이 값마다 달라 색 없이도 나뉜다. 안 됨은 알림, 나머지는 상태 알림 */
function ApplyLine({ apply }: { apply: ApplyView }) {
  const counts = typeof apply.acked === 'number' && typeof apply.target === 'number' && apply.target > 0 ? `적용 판에 닿은 파드 ${apply.acked}/${apply.target}` : null;
  const unconfirmed = apply.kind === 'apply-unconfirmed';
  return (
    <div className="col" style={{ gap: 4 }}>
      <p className="t-sm" role={unconfirmed ? 'alert' : 'status'} style={{ margin: 0, ...(unconfirmed ? { color: 'var(--danger)' } : {}) }}>
        {apply.label}
        {unconfirmed && apply.behindCount !== undefined ? ` · 판에 못 미친 파드 ${apply.behindCount}개` : ''}
        {counts ? ` · ${counts}` : ''}
      </p>
      {unconfirmed && apply.behind.length > 0 ? (
        <ul className="t-xs" style={{ margin: 0, paddingLeft: 16, overflowWrap: 'anywhere' }}>
          {apply.behind.map((b, i) => (
            <li key={`${b.pod}-${i}`}>
              {b.pod} · {b.version === null ? '판 없음(설정을 받지 못함)' : `판 ${b.version}`}
            </li>
          ))}
        </ul>
      ) : null}
      {apply.note ? <p className="t-xs muted" style={{ margin: 0 }}>{apply.note}</p> : null}
    </div>
  );
}

const ack = (s: CardState) => (typeof s.acked === 'number' && typeof s.target === 'number' ? `ack ${s.acked}/${s.target}` : null);

export function CommandCard({ detail, state, role, layout = 'desktop', busy = false, onApprove, onReject, onRetry, onRevert, onPostReview }: CommandCardProps) {
  const canOperate = role === 'operator' || role === 'commander';
  const progress = ack(state);
  const revert = revertAvailability({ role, layout, type: detail.type, params: detail.params ?? null });
  const view = detail.dryRun ? dryRunView(detail.dryRun) : null;
  const unacked = state.unacked && state.unacked.length > 0 ? state.unacked : null;
  const runbook = state.kind === 'failed' ? runbookLineOf(detail) : null;

  let line: ReactNode = null;
  let actions: ReactNode = null;
  // ACKED 명령의 되돌리기 단추(역할·배치·유형은 revertAvailability가 고른다)
  const revertButton: ReactNode = revert.canRequest ? (
    <button className="btn btn-outline" type="button" disabled={busy} onClick={onRevert}>
      {revertLabel(detail.type)}
    </button>
  ) : null;
  switch (state.kind) {
    case 'pending-approval':
      line = (
        <p className="t-sm">
          승인 대기{state.remainingMs !== undefined ? ` · 남은 시간 ${formatRemaining(state.remainingMs)}` : ''}
        </p>
      );
      if (canOperate && detail.canApprove === true) {
        actions = (
          <>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={onApprove}>
              승인
            </button>
            <button className="btn btn-outline" type="button" disabled={busy} onClick={onReject}>
              반려
            </button>
          </>
        );
      } else if (detail.canApprove === false) {
        actions = <p className="t-xs muted">요청자 본인은 승인할 수 없습니다</p>;
      }
      break;
    case 'rejected':
      line = <p className="t-sm">거부되었거나 승인 대기 10분이 지나 취소되었습니다</p>;
      break;
    case 'propagating':
      line = <p className="t-sm">전파 중{progress ? ` · ${progress}` : ''}</p>;
      break;
    case 'propagating-delayed':
      line = (
        <div className="col" style={{ gap: 4 }}>
          <p className="t-sm" role="status" style={{ color: 'var(--warning)' }}>
            전파가 늦어지고 있습니다{progress ? ` · ${progress}` : ''}
          </p>
          {unacked ? <p className="t-xs muted">아직 적용을 알리지 않은 곳: {unacked.join(', ')}</p> : null}
        </div>
      );
      break;
    case 'failed':
      line = (
        <div className="col" style={{ gap: 4 }}>
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            전파에 실패했습니다{progress ? ` · ${progress}` : ''}
          </p>
          {unacked ? <p className="t-xs muted">적용을 알리지 않은 곳: {unacked.join(', ')}</p> : null}
        </div>
      );
      if (canOperate && layout !== 'phone') {
        actions = (
          <button className="btn btn-primary" type="button" disabled={busy} onClick={onRetry}>
            다시 시도
          </button>
        );
      }
      break;
    case 'acked':
      line = <p className="t-sm">적용 확인{progress ? ` · ${progress}` : ''}</p>;
      actions = revertButton;
      break;
    case 'revert-pending':
      line = (
        <p className="t-sm">
          재개 승인을 기다립니다{state.remainingMs !== undefined ? ` · 남은 시간 ${formatRemaining(state.remainingMs)}` : ''}
        </p>
      );
      if (canOperate && detail.canApprove === true) {
        actions = (
          <>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={onApprove}>
              재개 승인
            </button>
            <button className="btn btn-outline" type="button" disabled={busy} onClick={onReject}>
              반려
            </button>
          </>
        );
      } else if (detail.canApprove === false) {
        actions = <p className="t-xs muted">요청자 본인은 승인할 수 없습니다</p>;
      }
      break;
    case 'reverted':
      line = (
        <div className="col" style={{ gap: 4 }}>
          <p className="t-sm">되돌림 · 이전 상태로 돌아갔습니다</p>
          {state.apply ? <ApplyLine apply={state.apply} /> : null}
        </div>
      );
      break;
    case 'auto-expired':
      line = (
        <div className="col" style={{ gap: 4 }}>
          <p className="t-sm">자동 만료 · 정한 시간이 지나 풀렸습니다</p>
          {state.apply ? <ApplyLine apply={state.apply} /> : null}
        </div>
      );
      break;
    case 'outbox-waiting':
    case 'apply-checking':
    case 'apply-confirmed':
    case 'apply-unconfirmed':
    case 'apply-unknown':
      line = state.apply ? <ApplyLine apply={state.apply} /> : null;
      // ACKED 설정형 명령의 적용 확인 다섯 값도 ACKED라 'acked'와 같은 되돌리기 단추를 단다(F-02-5-close ④-4)
      actions = revertButton;
      break;
    case 'done':
      line = <p className="t-sm">{stateLabel((detail.state ?? 'DRAFTED') as CommandStateValue)}</p>;
      break;
  }

  const reviewDue =
    (detail.type === 'KILL_SWITCH' || detail.type === 'AUTOMATION_STOP') && detail.postReviewDueAt ? formatKstDateTime(detail.postReviewDueAt) : null;
  const reviewText = detail.type === 'KILL_SWITCH' ? '판매 일시정지를 1인 실행으로 걸었습니다' : '입장 제어 자동화를 1인 긴급 실행으로 멈췄습니다';

  return (
    <article className="col" style={{ gap: 12 }} aria-label={`명령 ${cardTitle(detail)}`}>
      <div className="row between" style={{ gap: 8 }}>
        <h3 className="t-sm fw-b">{cardTitle(detail)}</h3>
        {/* 설정형 명령의 실행·ACKED는 ack가 아니라서 서버 상태 글('적용 확인') 대신 적용 확인 배지를 단다(계획 F-02-5 잔여 [가정] 1) */}
        {state.apply && state.kind === state.apply.kind ? (
          <Badge tone={state.apply.tone}>{state.apply.label}</Badge>
        ) : (
          <Badge tone={stateTone((detail.state ?? 'DRAFTED') as CommandStateValue)}>{stateLabel((detail.state ?? 'DRAFTED') as CommandStateValue)}</Badge>
        )}
      </div>
      {reviewDue ? (
        <div className="col" style={{ gap: 6, padding: 8, border: '1px solid var(--warning)', borderRadius: 6 }}>
          <p className="t-sm" role="status" style={{ margin: 0 }}>
            {reviewText}. {reviewDue}까지 사후 검토 보고서를 써야 합니다
          </p>
          {onPostReview ? (
            <button className="btn btn-outline btn-sm" type="button" onClick={onPostReview}>
              {role === 'commander' ? '보고서 쓰기' : '사후 검토 보기'}
            </button>
          ) : null}
        </div>
      ) : null}
      {line}
      {runbook ? (
        <p className="t-xs" style={{ margin: 0 }}>
          런북 CLI 한 줄: <code style={{ overflowWrap: 'anywhere' }}>{runbook}</code>
        </p>
      ) : null}
      <dl className="t-sm" style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: 6, margin: 0 }}>
        <dt className="muted">사유</dt>
        <dd style={{ margin: 0 }}>{detail.reason}</dd>
        <dt className="muted">요청자</dt>
        <dd style={{ margin: 0 }}>
          {detail.requestedBy?.displayName ?? detail.requestedBy?.adminAccountId} · {detail.requestedBy?.role}
        </dd>
        <dt className="muted">요청 시각</dt>
        <dd style={{ margin: 0 }}>{formatKstDateTime(detail.createdAt)}</dd>
        {detail.lastError ? (
          <>
            <dt className="muted">마지막 실패</dt>
            <dd style={{ margin: 0 }}>{detail.lastError}</dd>
          </>
        ) : null}
      </dl>
      {actions ? (
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          {actions}
        </div>
      ) : null}
      {view ? (
        <details>
          <summary className="t-sm fw-b">접수 때 본 실행 전 모의</summary>
          <DryRunPanel view={view} />
        </details>
      ) : null}
    </article>
  );
}
