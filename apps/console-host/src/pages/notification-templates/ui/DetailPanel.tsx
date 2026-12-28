// SCR-073 상세(d5 §7.20): 본문 미리보기(변수 강조)·문자 대체·검토 항목·이전 판과 비교·해시·git SHA·제공자 시간선·반려 사유.
// 역할별 단추는 보이기만 막고 서버가 다시 막는다. 제출자와 같은 commander는 활성 단추를 미리 막는다(2인 규칙).
import type { OpsNotificationTemplateDetail } from '@peaket/api-client/model';
import { StaffName } from '@/features/staff-name';
import { loginHref } from '@/shared/lib/login-document';
import {
  CHECK_IDS,
  CHECK_LABEL,
  EMPHASIZE_LABEL,
  EVENT_LABEL,
  MESSAGE_TYPE_LABEL,
  nextAction,
  notificationAvailability,
  providerStatusLabel,
  REJECT_REASON_LABEL,
  reviewPeriodText,
  shortHash,
  splitVariables,
  stampKst,
  STATUS_LABEL,
  STATUS_TONE,
  submitterOf,
  templateTitle,
  type NotificationAction,
  type NotificationLayout,
  type NotificationRole,
} from '../model/notification-templates';
import { VersionCompare } from './VersionCompare';

/** 모르는 사유 코드는 보이지 않는다 */
const rejectReasonLabel = (code: string): string => REJECT_REASON_LABEL[code] ?? '확인 필요';

export interface DetailProblem {
  readonly status: number;
  readonly message: string;
}

export function DetailPanel({
  role,
  layout,
  accountId,
  detail,
  busy,
  problem,
  onBack,
  onReview,
  onSubmit,
  onRefresh,
  onActivate,
  onRetire,
}: {
  role: NotificationRole;
  layout: NotificationLayout;
  accountId: string | null;
  detail: OpsNotificationTemplateDetail;
  busy: boolean;
  problem: DetailProblem | null;
  onBack: () => void;
  onReview: () => void;
  onSubmit: () => void;
  onRefresh: () => void;
  onActivate: () => void;
  onRetire: () => void;
}) {
  // 역할·배치 판정은 편의다(휴대폰은 보기만). 서버가 요청마다 같은 규칙을 다시 본다
  const allow = (action: NotificationAction) => notificationAvailability({ role, layout, action });
  const canReview = allow('review');
  const canSubmit = allow('submit');
  const canRefresh = allow('refresh');
  const canActivate = allow('activate');
  const canRetire = allow('retire');
  const submitter = submitterOf(detail);
  // 제출자와 같은 commander는 활성할 수 없다(2인 규칙). 화면은 미리 막고 서버가 다시 본다
  const sameSubmitter = submitter !== null && accountId !== null && submitter === accountId;
  // 지금 상태에서 뜻이 있는 단추만 그린다(ACTIVE는 새로 고침·폐기 둘이고, 반려·폐기·중지 상태는 없다)
  const actionStatus = detail.status;
  const showReview = actionStatus === 'DRAFT' || actionStatus === 'IN_REVIEW';
  const showSubmit = actionStatus === 'READY';
  const showRefresh = actionStatus === 'SUBMITTED' || actionStatus === 'ACTIVE';
  const showActivate = actionStatus === 'APPROVED';
  const showRetire = actionStatus === 'ACTIVE';
  const anyAction = (showReview && canReview.allowed) || (showSubmit && canSubmit.allowed) || (showRefresh && canRefresh.allowed) || (showActivate && canActivate.allowed) || (showRetire && canRetire.allowed);

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn btn-ghost btn-sm" type="button" onClick={onBack}>
          ← 목록
        </button>
        <h1 className="t-xl" style={{ margin: 0 }}>{templateTitle(detail)}</h1>
        <span className={`badge ${STATUS_TONE[detail.status]}`}>{STATUS_LABEL[detail.status]}</span>
        {detail.providerStatus && detail.providerStatus !== detail.status ? <span className="badge badge-outline">제공자 {providerStatusLabel(detail.providerStatus)}</span> : null}
      </div>

      {problem ? (
        <div className="banner banner-warning desk-notice" role="alert">
          <div className="banner-body">
            {problem.message} {problem.status === 401 ? <a className="link" href={loginHref()}>로그인</a> : null}
          </div>
        </div>
      ) : null}
      {detail.status === 'SUSPENDED' ? (
        <div className="banner banner-warning" role="alert">
          제공자가 이 판을 정지했습니다. 알림톡을 멈추고 문자 대체로 보냅니다.
        </div>
      ) : null}
      {detail.providerStatus === 'UNKNOWN' ? (
        <div className="banner banner-warning" role="note">
          <div className="banner-body">제공자 상태를 확인하지 못했습니다. 제출 결과는 모를 수 있습니다. 같은 템플릿 코드로 다시 확인합니다.</div>
          <button
            className="btn btn-outline btn-sm"
            type="button"
            disabled={!canRefresh.allowed || busy}
            onClick={onRefresh}
          >
            지금 다시 확인
          </button>
        </div>
      ) : null}
      {detail.rejectReasonCode ? (
        <div className="banner banner-warning" role="note">
          반려 사유: {rejectReasonLabel(detail.rejectReasonCode)}
        </div>
      ) : null}

      <div className="grid-12" style={{ rowGap: 16, alignItems: 'start' }}>
        <div className="span-8 col" style={{ gap: 16 }}>
          <section className="widget" aria-labelledby="nt-body-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="nt-body-h">
                본문 미리보기
              </h2>
              <span className="t-xs muted">변수는 #&#123;…&#125; 글자로 표시합니다</span>
            </div>
            <div className="widget-body" style={{ padding: 16 }}>
              <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
                {splitVariables(detail.body).map((part, i) =>
                  part.variable ? (
                    <mark key={i} className="badge badge-info" style={{ marginRight: 2 }}>
                      {part.text}
                    </mark>
                  ) : (
                    <span key={i}>{part.text}</span>
                  ),
                )}
              </p>
            </div>
          </section>

          <section className="widget" aria-labelledby="nt-fallback-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="nt-fallback-h">
                문자 대체
              </h2>
            </div>
            <div className="widget-body" style={{ padding: 16 }}>
              <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{detail.fallbackBody}</p>
            </div>
          </section>

          <section className="widget" aria-labelledby="nt-checks-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="nt-checks-h">
                내부 검토 항목(C1~C10)
              </h2>
              <span className="t-xs muted">{detail.reviewChecklistVersion ? `검토 항목 판 ${detail.reviewChecklistVersion}` : '아직 검토 전'}</span>
            </div>
            <div className="widget-body" style={{ padding: 16 }}>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
                {CHECK_IDS.map((id) => (
                  <li key={id} className="row" style={{ gap: 8 }}>
                    <span aria-hidden="true">{detail.checks.includes(id) ? '✓' : '—'}</span>
                    <span className="t-sm">
                      <strong>{id}</strong> {CHECK_LABEL[id]}
                    </span>
                    <span className="sr-only">{detail.checks.includes(id) ? '확인함' : '확인하지 않음'}</span>
                  </li>
                ))}
              </ul>
              {detail.checks.length === 0 ? <p className="hint">내부 검토 승인 전입니다. cs_lead가 C1~C10을 모두 확인해야 승인할 수 있습니다.</p> : null}
            </div>
          </section>

          <section className="widget" aria-labelledby="nt-compare-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="nt-compare-h">
                이전 판과 비교
              </h2>
            </div>
            <div className="widget-body" style={{ padding: 16 }}>
              {detail.previousTemplateId ? <VersionCompare detail={detail} previousId={detail.previousTemplateId} /> : <p className="t-sm muted">이 종류와 언어의 첫 판입니다.</p>}
            </div>
          </section>

          <section className="widget" aria-labelledby="nt-meta-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="nt-meta-h">
                해시·판 정보
              </h2>
            </div>
            <div className="widget-body" style={{ padding: 16 }}>
              <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '6px 16px', margin: 0 }}>
                <dt className="t-xs muted">템플릿 코드</dt>
                <dd className="t-sm" style={{ margin: 0 }}>
                  {detail.templateCode}
                </dd>
                <dt className="t-xs muted">본문 해시</dt>
                <dd className="t-sm" style={{ margin: 0 }} title={detail.contentSha256}>
                  {shortHash(detail.contentSha256)}
                </dd>
                <dt className="t-xs muted">코드 판(git)</dt>
                <dd className="t-sm" style={{ margin: 0 }}>
                  {detail.gitSha}
                </dd>
                <dt className="t-xs muted">분류</dt>
                <dd className="t-sm" style={{ margin: 0 }}>
                  카테고리 {detail.categoryCode ?? '없음'} · {MESSAGE_TYPE_LABEL[detail.messageType ?? ''] ?? '확인 필요'} · {EMPHASIZE_LABEL[detail.emphasizeType ?? ''] ?? '확인 필요'}
                </dd>
                <dt className="t-xs muted">제공자</dt>
                <dd className="t-sm" style={{ margin: 0 }}>
                  {detail.provider === 'SOLAPI' ? '솔라피' : detail.provider ? '확인 필요' : '제출 전'} {detail.providerTemplateId ? `· ${detail.providerTemplateId}` : ''}
                </dd>
                <dt className="t-xs muted">검토 기간</dt>
                <dd className="t-sm" style={{ margin: 0 }}>
                  {reviewPeriodText(detail)}
                </dd>
              </dl>
            </div>
          </section>
        </div>

        <div className="span-4 col" style={{ gap: 16 }}>
          <section className="widget" aria-labelledby="nt-do-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="nt-do-h">
                할 일
              </h2>
              <span className="t-xs muted">{nextAction(detail.status)}</span>
            </div>
            <div className="widget-body" style={{ padding: 16, display: 'grid', gap: 8 }}>
              {/* disabled 대신 aria-disabled를 쓴다. 단추가 초점을 잃지 않아 키보드 사용자가 까닭(aria-describedby)을 읽을 수 있다 */}
              {showReview ? (
                <button
                  className="btn btn-primary"
                  type="button"
                  aria-disabled={canReview.allowed && !busy ? undefined : 'true'}
                  aria-describedby={canReview.allowed ? undefined : 'nt-review-why'}
                  onClick={() => {
                    if (canReview.allowed && !busy) onReview();
                  }}
                >
                  내부 검토 승인·반려
                </button>
              ) : null}
              {showReview && !canReview.allowed ? (
                <p className="t-xs muted" id="nt-review-why">
                  {canReview.reason}
                </p>
              ) : null}
              {sameSubmitter && showActivate ? <p className="hint">제출한 사람과 같은 사람은 활성할 수 없습니다. 다른 commander에게 요청하세요.</p> : null}
              {showActivate ? (
                <button
                  className="btn btn-primary"
                  type="button"
                  aria-disabled={canActivate.allowed && !sameSubmitter && !busy ? undefined : 'true'}
                  aria-describedby={canActivate.allowed && !sameSubmitter ? undefined : 'nt-activate-why'}
                  onClick={() => {
                    if (canActivate.allowed && !sameSubmitter && !busy) onActivate();
                  }}
                >
                  활성
                </button>
              ) : null}
              {showActivate && (!canActivate.allowed || sameSubmitter) ? (
                <p className="t-xs muted" id="nt-activate-why">
                  {sameSubmitter ? '제출자와 다른 commander가 활성해야 합니다' : canActivate.reason}
                </p>
              ) : null}
              {showSubmit ? (
                <button
                  className="btn btn-secondary"
                  type="button"
                  aria-disabled={canSubmit.allowed && !busy ? undefined : 'true'}
                  aria-describedby={canSubmit.allowed ? undefined : 'nt-submit-why'}
                  onClick={() => {
                    if (canSubmit.allowed && !busy) onSubmit();
                  }}
                >
                  제공자에 제출
                </button>
              ) : null}
              {showSubmit && !canSubmit.allowed ? (
                <p className="t-xs muted" id="nt-submit-why">
                  {canSubmit.reason}
                </p>
              ) : null}
              {showRefresh ? (
                <button
                  className="btn btn-secondary"
                  type="button"
                  aria-disabled={canRefresh.allowed && !busy ? undefined : 'true'}
                  onClick={() => {
                    if (canRefresh.allowed && !busy) onRefresh();
                  }}
                >
                  상태 새로 고침
                </button>
              ) : null}
              {showRefresh && !canRefresh.allowed ? <p className="t-xs muted">상태 새로 고침은 operator·commander가 합니다.</p> : null}
              {showRetire ? (
                <button
                  className="btn btn-danger"
                  type="button"
                  aria-disabled={canRetire.allowed && !busy ? undefined : 'true'}
                  onClick={() => {
                    if (canRetire.allowed && !busy) onRetire();
                  }}
                >
                  중지·폐기
                </button>
              ) : null}
              {showRetire && !canRetire.allowed ? <p className="t-xs muted">{canRetire.reason}</p> : null}
              {!anyAction ? <p className="t-xs muted">지금 이 판에서 할 수 있는 일이 없습니다.</p> : null}
              {showActivate ? <p className="t-xs muted">활성하면 새 작업부터 이 판으로 갑니다. 진행 중인 작업은 24시간 동안 옛 판으로 갑니다.</p> : null}
            </div>
          </section>

          <section className="widget" aria-labelledby="nt-events-h">
            <div className="widget-head">
              <h2 className="t-sm fw-b" id="nt-events-h">
                제공자 시간선
              </h2>
            </div>
            <div className="widget-body" style={{ padding: 16 }}>
              {detail.events.length === 0 ? <p className="muted">아직 기록이 없습니다.</p> : null}
              <ol style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 10 }}>
                {detail.events.map((event) => (
                  <li key={event.eventId} className="col" style={{ gap: 2 }}>
                    <span className="t-sm fw-b">{EVENT_LABEL[event.event] ?? '확인 필요'}</span>
                    <span className="t-xs muted">{stampKst(event.createdAt)}</span>
                    <span className="t-xs muted">
                      {event.actorId ? <StaffName accountId={event.actorId} /> : '시스템'}
                      {event.reasonCode ? ` · ${rejectReasonLabel(event.reasonCode)}` : ''}
                    </span>
                    {event.note ? <span className="t-xs">{event.note}</span> : null}
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
