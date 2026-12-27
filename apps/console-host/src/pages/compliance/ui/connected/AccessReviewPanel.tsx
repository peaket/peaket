// SCR-032 접속기록 점검(FR-064, d5 §7.5). 월 점검 완료·이상 건 사유·사후조치, 데모 환경의 자기 점검(시연)을 보인다.
// 이상 건마다 [근거 보기]로 자동 탐지 근거(건수·시각·시간대·가린 대역, OPS-275 ADR-0405 결정 3)를 펼친다. 근거 읽기는 부모가 하고 여기는 받은 값만 그린다.
import { Fragment, useState } from 'react';
import { evidenceFieldsOf, type EvidenceLoad } from '../../model/access-evidence';
import { actionAvailability, FINDING_ACTION_LABELS, FINDING_ACTIONS, FINDING_RULE_LABELS, type ComplianceLayout, type ComplianceRole } from '../../model/compliance';

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
interface FindingDraft {
  reason: string;
  action: string;
}
const EMPTY_DRAFT: FindingDraft = { reason: '', action: 'NONE' };
const NO_EVIDENCE: Readonly<Record<string, EvidenceLoad>> = {};

/** 펼친 근거 한 건(읽는 중·오류·값) */
function EvidenceBody({ load }: { load: EvidenceLoad }) {
  if (load.kind === 'loading') {
    return (
      <p className="t-sm muted" role="status">
        근거를 불러오는 중…
      </p>
    );
  }
  if (load.kind === 'error') {
    return (
      <p className="t-sm" role="alert">
        {load.text}
      </p>
    );
  }
  const { view } = load;
  return (
    <>
      <dl className="kv">
        {evidenceFieldsOf(view).map((f) => (
          <Fragment key={f.label}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </Fragment>
        ))}
      </dl>
      <p className="t-xs muted">접속지는 가린 대역(IPv4 /24, IPv6 /48)으로만 보입니다.</p>
      {view.accessIds.length > 0 ? (
        <details>
          <summary className="t-xs">접속기록 ID 목록</summary>
          <ul className="mono t-xs" style={{ margin: 0, paddingLeft: 18 }}>
            {view.accessIds.map((id) => (
              <li key={id}>{id}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

export function AccessReviewPanel({
  role,
  layout,
  demo,
  review,
  findings,
  myAccountId,
  busy,
  onComplete,
  onResolve,
  evidence = NO_EVIDENCE,
  onEvidence,
}: {
  role: ComplianceRole;
  layout: ComplianceLayout;
  demo: boolean;
  review: Record<string, unknown>;
  findings: readonly Record<string, unknown>[];
  /** 지금 세션의 관리 계정 ID. 서버 AccessFindingView에는 self 칸이 없어 subjectAccountId와 견준다 */
  myAccountId?: string;
  busy: boolean;
  onComplete: () => void;
  onResolve: (findingId: string, d: { reason: string; action: string }) => void;
  /** 펼친 이상 건의 근거(이상 건 ID → 읽는 중·값·오류). 없는 ID는 접힌 것이다 */
  evidence?: Readonly<Record<string, EvidenceLoad>>;
  /** [근거 보기]·[근거 접기]: 부모가 펼침을 바꾸고 처음 펼칠 때 근거를 읽는다 */
  onEvidence: (findingId: string) => void;
}) {
  const a = actionAvailability({ role, tab: 'access-reviews', layout, view: 'FULL', detail: review, demo });
  // 사유와 조치는 이상 건마다 따로 적는다
  const [drafts, setDrafts] = useState<Record<string, FindingDraft>>({});
  const phone = layout === 'phone';
  // 서버 AccessReviewView는 state가 아니라 completedAt을 준다(openapi·compliance-views.ts).
  const completed = text(review.completedAt) !== '';
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="col" style={{ gap: 2 }}>
          <h3 className="t-md fw-b">접속기록 정기 점검 {text(review.period)}</h3>
          <span className="t-xs muted">점검자 commander · 자기 기록은 다른 commander가 점검합니다</span>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {demo ? <span className="badge">데모 환경</span> : null}
          <span className={`badge${completed ? ' badge-success' : ' badge-warning'}`}>{completed ? '완료' : '진행 중'}</span>
        </div>
      </div>
      <div className="row between wrap" style={{ gap: 8 }}>
        <p className="t-sm muted">{completed ? `점검 완료 ${text(review.completedAt)}. ` : ''}이번 달 점검을 마치면 완료를 기록합니다. 이상 건은 사유 확인과 사후조치를 기록할 때까지 미조치로 남습니다.</p>
        <button className="btn btn-primary" type="button" disabled={!a.completeReview.enabled || busy} aria-disabled={!a.completeReview.enabled} title={a.completeReview.reason} onClick={onComplete}>
          월 정기 점검 완료
        </button>
      </div>
      {!a.completeReview.enabled && a.completeReview.reason ? <p className="hint">{a.completeReview.reason}</p> : null}
      <div className="col" style={{ gap: 8 }}>
        <h4 className="eyebrow">자동 탐지 이상 건</h4>
        {findings.length === 0 ? <p className="t-sm muted">이번 달 이상 건이 없습니다.</p> : null}
        {findings.map((f) => {
          const id = text(f.findingId);
          const draft = drafts[id] ?? EMPTY_DRAFT;
          const edit = (change: Partial<FindingDraft>) => setDrafts((prev) => ({ ...prev, [id]: { ...draft, ...change } }));
          const self = myAccountId !== undefined && text(f.subjectAccountId) === myAccountId;
          const closed = text(f.closedAt) !== '';
          const row = actionAvailability({ role, tab: 'access-reviews', layout, view: 'FULL', detail: { ...f, self }, demo });
          const canSelf = self && demo && row.selfResolve.enabled && !closed;
          const canResolve = !closed && (!self || demo) && row.resolveFinding.enabled;
          const rule = FINDING_RULE_LABELS[text(f.rule)] ?? (text(f.rule) || '이상 건');
          const actionLabel = FINDING_ACTION_LABELS[text(f.action)] ?? text(f.action);
          const ev = Object.hasOwn(evidence, id) ? evidence[id] : undefined;
          const evidenceId = `finding-evidence-${id}`;
          return (
            <div key={id} className="card-flat pad col" style={{ gap: 6 }}>
              <div className="row between wrap" style={{ gap: 6 }}>
                <span className="t-sm">{rule} · {text(f.subjectAccountId) || '계정 가림'} · {text(f.detectedAt) || '—'}</span>
                <span className="row" style={{ gap: 4 }}>
                  <span className={`badge${closed ? ' badge-success' : ' badge-warning'}`}>{closed ? '종결' : '열림'}</span>
                  {closed && actionLabel ? <span className="badge badge-success">{actionLabel}</span> : null}
                  {self ? <span className="badge badge-warning">본인</span> : null}
                  {f.selfReviewDemo === true ? <span className="badge badge-success">자기 점검(시연)</span> : null}
                </span>
              </div>
              {self && !demo ? <p className="hint">본인 접속기록은 다른 commander가 점검하고 종결합니다.</p> : null}
              {demo ? (
                <p className="t-xs muted">데모 환경에서만 본인 기록을 종결할 수 있습니다. 종결 기록과 점검 보고 요약에 '자기 점검(시연)'이 남습니다. 운영 환경에서는 다른 commander가 점검하고 종결합니다.</p>
              ) : null}
              <div className="row wrap" style={{ gap: 8 }}>
                <label className="field" style={{ flex: 1 }}>
                  <span className="label">확인한 사유(소명)</span>
                  <input className="input" value={draft.reason} maxLength={2000} disabled={!(canResolve || canSelf) || busy} onChange={(e) => edit({ reason: e.target.value })} />
                </label>
                <label className="field" style={{ minWidth: 160 }}>
                  <span className="label">사후조치</span>
                  <select className="input" value={draft.action} disabled={!(canResolve || canSelf) || busy} onChange={(e) => edit({ action: e.target.value })}>
                    {FINDING_ACTIONS.map((k) => <option key={k} value={k}>{FINDING_ACTION_LABELS[k]}</option>)}
                  </select>
                </label>
                <button className="btn btn-outline" type="button" disabled={!canResolve || busy} aria-disabled={!canResolve} title={a.resolveFinding.reason} onClick={() => onResolve(id, draft)}>
                  이상 건 종결
                </button>
                {demo && self ? (
                  <button className="btn btn-primary" type="button" disabled={!canSelf || busy} aria-disabled={!canSelf} title={a.selfResolve.reason} onClick={() => onResolve(id, draft)}>
                    자기 점검(시연)으로 종결
                  </button>
                ) : null}
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  aria-expanded={ev !== undefined}
                  aria-controls={evidenceId}
                  disabled={!row.viewEvidence.enabled}
                  aria-disabled={!row.viewEvidence.enabled}
                  title={row.viewEvidence.reason}
                  onClick={() => onEvidence(id)}
                >
                  {ev ? '근거 접기' : '근거 보기'}
                </button>
              </div>
              <div id={evidenceId} className="col" style={{ gap: 6 }} role="region" aria-label={`${rule} 이상 건 근거`} hidden={ev === undefined}>
                {ev ? <EvidenceBody load={ev} /> : null}
              </div>
            </div>
          );
        })}
      </div>
      {phone ? <p className="hint">등록과 집행은 태블릿이나 데스크톱에서 합니다.</p> : null}
    </div>
  );
}
