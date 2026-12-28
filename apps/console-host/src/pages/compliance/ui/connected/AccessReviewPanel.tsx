// SCR-032 접속기록 점검(FR-064, d5 §7.5). 월 점검 완료·이상 건 사유·사후조치, 데모 환경의 자기 점검(시연)을 보인다.
// 이상 건마다 [근거 보기]로 자동 탐지 근거(건수·시각·시간대·가린 대역, OPS-275 ADR-0405 결정 3)를 펼친다. 근거 읽기는 부모가 하고 여기는 받은 값만 그린다.
import { Fragment, useState } from 'react';
import { BigScreenNote } from '@/features/screen-access';
import { StaffName } from '@/features/staff-name';
import { kstExact } from '@/shared/lib/kst';
import { evidenceFieldsOf, type EvidenceLoad } from '../../model/access-evidence';
import { ruleLabel } from '../../model/access-summary';
import { actionAvailability, FINDING_ACTION_LABELS, FINDING_ACTIONS, type ComplianceLayout, type ComplianceRole } from '../../model/compliance';
import { text } from '../../model/raw-values';

type Finding = Record<string, unknown>;
interface FindingDraft {
  reason: string;
  action: string;
}
const EMPTY_DRAFT: FindingDraft = { reason: '', action: 'NONE' };
const NO_EVIDENCE: Readonly<Record<string, EvidenceLoad>> = {};
const OWN_FINDING_WHY = '본인 접속기록은 다른 commander가 점검하고 종결합니다.';
const DEMO_OWN_FINDING_NOTE = "데모 환경에서만 본인 기록을 종결할 수 있습니다. 종결 기록과 점검 보고 요약에 '자기 점검(시연)'이 남습니다. 운영 환경에서는 다른 commander가 점검하고 종결합니다.";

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
      <dl className="legal-facts t-sm">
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

/** 종결한 이상 건에 남긴 사유와 조치 */
function ClosedFinding({ finding }: { finding: Finding }) {
  return (
    <dl className="legal-facts t-sm">
      <dt>확인한 사유</dt>
      <dd className="legal-prose">{text(finding.reason) || '—'}</dd>
      <dt>사후조치</dt>
      <dd>{FINDING_ACTION_LABELS[text(finding.action)] ?? '확인 필요'}</dd>
      <dt>종결 시각</dt>
      <dd>{kstExact(text(finding.closedAt))}</dd>
    </dl>
  );
}

interface ResolutionFormProps {
  /** 데모 환경의 본인 이상 건은 '자기 점검(시연)'으로만 닫는다 */
  isSelfDemo: boolean;
  busy: boolean;
  onResolve(draft: FindingDraft): void;
  onRegisterIncident(reason: string): void;
}

function ResolutionForm({ isSelfDemo, busy, onResolve, onRegisterIncident }: ResolutionFormProps) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  return (
    <form
      className="col"
      style={{ gap: 8 }}
      onSubmit={(e) => {
        e.preventDefault();
        onResolve(draft);
      }}
    >
      <div className="legal-form-row">
        <label className="field">
          <span className="label">확인한 사유(소명)</span>
          <input className="input" value={draft.reason} maxLength={2000} disabled={busy} onChange={(e) => setDraft((d) => ({ ...d, reason: e.target.value }))} />
        </label>
        <label className="field">
          <span className="label">사후조치</span>
          <select className="input" value={draft.action} disabled={busy} onChange={(e) => setDraft((d) => ({ ...d, action: e.target.value }))}>
            {FINDING_ACTIONS.map((k) => (
              <option key={k} value={k}>
                {FINDING_ACTION_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {draft.action === 'INCIDENT' ? <p className="hint">이 조치를 골라도 보안 사고가 만들어지지는 않습니다. 아직 등록하지 않았으면 [보안 사고로 등록]을 눌러 주세요.</p> : null}
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>
          {isSelfDemo ? '자기 점검(시연)으로 종결' : '이상 건 종결'}
        </button>
        {isSelfDemo ? null : (
          <button className="btn btn-outline btn-sm" type="button" disabled={busy} onClick={() => onRegisterIncident(draft.reason)}>
            보안 사고로 등록
          </button>
        )}
      </div>
    </form>
  );
}

export interface AccessReviewPanelProps {
  role: ComplianceRole;
  layout: ComplianceLayout;
  demo: boolean;
  review: Record<string, unknown>;
  findings: readonly Finding[];
  /** 지금 세션의 관리 계정 ID. 이상 건의 대상과 견주어 본인 기록인지 가른다 */
  myAccountId?: string;
  busy: boolean;
  onComplete(): void;
  onResolve(findingId: string, d: FindingDraft): void;
  /** 이 이상 건을 보안 사고로 등록하고 종결한다 */
  onRegisterIncident(finding: Finding, reason: string): void;
  /** 펼친 이상 건의 근거(이상 건 ID → 읽는 중·값·오류). 없는 ID는 접힌 것이다 */
  evidence?: Readonly<Record<string, EvidenceLoad>>;
  /** [근거 보기]·[근거 접기]: 부모가 펼침을 바꾸고 처음 펼칠 때 근거를 읽는다 */
  onEvidence(findingId: string): void;
}

export function AccessReviewPanel({ role, layout, demo, review, findings, myAccountId, busy, onComplete, onResolve, onRegisterIncident, evidence = NO_EVIDENCE, onEvidence }: AccessReviewPanelProps) {
  const can = actionAvailability({ role, tab: 'access-reviews', layout, view: 'FULL', detail: review, demo });
  const isPhone = layout === 'phone';
  const isCompleted = text(review.completedAt) !== '';
  const isMine = (f: Finding) => myAccountId !== undefined && text(f.subjectAccountId) === myAccountId;
  const isClosed = (f: Finding) => text(f.closedAt) !== '';
  // 자기 기록이 남은 점검을 스스로 완료하면 견제가 되지 않는다(d5 §7.5 ⑧)
  const hasOwnOpen = !demo && findings.some((f) => isMine(f) && !isClosed(f));
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="col" style={{ gap: 2 }}>
          <h3 className="t-md fw-b">접속기록 정기 점검 {text(review.period)}</h3>
          <span className="t-xs muted">commander가 점검합니다. 자기 기록은 다른 commander가 점검합니다.</span>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <span className="badge">{demo ? '데모 환경' : '운영 환경'}</span>
          <span className={`badge${isCompleted ? ' badge-success' : ' badge-warning'}`}>{isCompleted ? '완료' : '진행 중'}</span>
        </div>
      </div>
      {isCompleted ? (
        <p className="t-sm">{kstExact(text(review.completedAt))}에 점검을 완료했습니다.</p>
      ) : (
        <div className="col" style={{ gap: 8 }}>
          <p className="t-sm muted">이번 달 점검을 마치면 완료를 기록합니다. 이상 건은 사유 확인과 사후조치를 기록할 때까지 미조치로 남습니다.</p>
          {isPhone ? null : (
            <div className="row wrap" style={{ gap: 8 }}>
              <button className="btn btn-primary" type="button" disabled={!can.completeReview.enabled || hasOwnOpen || busy} onClick={onComplete}>
                월 정기 점검 완료
              </button>
              {can.completeReview.reason || hasOwnOpen ? <p className="hint">{can.completeReview.reason ?? OWN_FINDING_WHY}</p> : null}
            </div>
          )}
        </div>
      )}
      <section className="legal-section" aria-labelledby="review-findings-h">
        <h4 className="t-sm fw-b" id="review-findings-h">
          자동 탐지 이상 건 {findings.length}건
        </h4>
        {findings.length === 0 ? <p className="t-sm muted">이번 달 이상 건이 없습니다.</p> : null}
        {findings.map((f) => {
          const id = text(f.findingId);
          const isSelf = isMine(f);
          const row = actionAvailability({ role, tab: 'access-reviews', layout, view: 'FULL', detail: { ...f, self: isSelf }, demo });
          const rule = ruleLabel(text(f.rule));
          const shown = Object.hasOwn(evidence, id) ? evidence[id] : undefined;
          const evidenceId = `finding-evidence-${id}`;
          return (
            <article key={id} className="card-flat pad col" style={{ gap: 8 }} aria-label={`${rule} 이상 건`}>
              <div className="row between wrap" style={{ gap: 6 }}>
                <span className="col" style={{ gap: 2 }}>
                  <span className="t-sm fw-b">{rule}</span>
                  <span className="t-xs muted">
                    대상 <StaffName accountId={text(f.subjectAccountId)} /> · 탐지 {kstExact(text(f.detectedAt))}
                  </span>
                </span>
                <span className="row wrap" style={{ gap: 4 }}>
                  <span className={`badge${isClosed(f) ? ' badge-success' : ' badge-warning'}`}>{isClosed(f) ? '종결' : '열림'}</span>
                  {isSelf ? <span className="badge badge-warning">본인</span> : null}
                  {f.selfReviewDemo === true ? <span className="badge badge-success">자기 점검(시연)</span> : null}
                </span>
              </div>
              {isClosed(f) ? <ClosedFinding finding={f} /> : null}
              {!isClosed(f) && isSelf ? <p className="hint">{demo ? DEMO_OWN_FINDING_NOTE : OWN_FINDING_WHY}</p> : null}
              {!isClosed(f) && row.resolveFinding.enabled ? (
                <ResolutionForm isSelfDemo={isSelf} busy={busy} onResolve={(draft) => onResolve(id, draft)} onRegisterIncident={(reason) => onRegisterIncident(f, reason)} />
              ) : null}
              <div className="row wrap" style={{ gap: 8 }}>
                <button className="btn btn-ghost btn-sm" type="button" aria-expanded={shown !== undefined} aria-controls={evidenceId} disabled={!row.viewEvidence.enabled} title={row.viewEvidence.reason} onClick={() => onEvidence(id)}>
                  {shown ? '근거 접기' : '근거 보기'}
                </button>
              </div>
              <div id={evidenceId} className="col" style={{ gap: 6 }} role="region" aria-label={`${rule} 이상 건 근거`} hidden={shown === undefined}>
                {shown ? <EvidenceBody load={shown} /> : null}
              </div>
            </article>
          );
        })}
      </section>
      {isPhone ? <BigScreenNote what="점검 완료와 이상 건 종결" /> : null}
    </div>
  );
}
