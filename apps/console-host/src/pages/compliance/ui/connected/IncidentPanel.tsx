// SCR-032 보안 사고 상세(FR-063, d5 §7.5). 의무별 기한·해당 판단·신고 기록·종결과 통지 문안을 보인다.
import { useState } from 'react';
import { BigScreenNote } from '@/features/screen-access';
import { StaffName } from '@/features/staff-name';
import { kstDateTime, kstExact } from '@/shared/lib/kst';
import { fromKstInput } from '@/shared/lib/kst-input';
import {
  actionAvailability,
  deadlineView,
  DETERMINATION_LABELS,
  dutyLabel,
  INCIDENT_KIND_LABELS,
  incidentDutyView,
  incidentStatusLabel,
  type Availability,
  type ComplianceLayout,
  type ComplianceRole,
  type DutyRow,
} from '../../model/compliance';
import { outageText } from '../../model/outage';
import { arr, text } from '../../model/raw-values';
import { UserNoticePreview } from './UserNoticePreview';

type Incident = Record<string, unknown>;
export interface FilingDraft {
  duty: string;
  channel: string;
  doneAt: string;
  summary: string;
}

export interface IncidentPanelProps {
  role: ComplianceRole;
  layout: ComplianceLayout;
  incident: Incident;
  nowMs: number;
  busy: boolean;
  onDetermine(outcome: string, reason: string): void;
  /** 기록했으면 true */
  onFile(draft: FilingDraft): Promise<boolean>;
  onClose(): void;
}

function IncidentBanner({ incident, nowMs }: { incident: Incident; nowMs: number }) {
  if (incident.status === 'CLOSED') return null;
  if (!text(incident.decidedAt)) {
    return (
      <div className="banner banner-danger" role="status">
        <div className="banner-body">
          <span className="banner-title">SEV1 보안 사고입니다. commander의 해당 판단을 기다립니다</span>
          신고·통지 기한은 판단과 상관없이 인지 시각부터 셉니다.
        </div>
      </div>
    );
  }
  const next = incidentDutyView(incident, nowMs).find((d) => !d.doneAt && d.dueAt !== null && d.dueAt === incident.nextDueAt);
  if (!next) return null;
  const isUrgent = next.tone === 'danger' || next.tone === 'overdue';
  return (
    <div className={`banner ${isUrgent ? 'banner-danger' : 'banner-warning'}`} role="status">
      <div className="banner-body">
        다음 할 일: {next.label} · {next.text}
      </div>
    </div>
  );
}

function IncidentFacts({ incident, nowMs }: { incident: Incident; nowMs: number }) {
  return (
    <>
      <p className="t-sm legal-prose">{text(incident.summary) || '사고 요약 없음'}</p>
      <dl className="legal-facts t-sm">
        <dt>인지 시각</dt>
        <dd>{kstExact(text(incident.awareAt))}</dd>
        <dt>대상 수</dt>
        <dd>{typeof incident.affectedCount === 'number' ? `${incident.affectedCount.toLocaleString('ko-KR')}명` : '모름'}</dd>
        <dt>민감·고유식별정보</dt>
        <dd>{incident.sensitiveOrUnique ? '포함' : '없음'}</dd>
        <dt>외부 불법 접근</dt>
        <dd>{incident.externalAccess ? '있음' : '없음'}</dd>
        <dt>장애 지속 시간</dt>
        <dd>{outageText(text(incident.outageStartedAt), text(incident.outageEndedAt), nowMs)}</dd>
      </dl>
    </>
  );
}

function DeterminationSummary({ incident }: { incident: Incident }) {
  const decision = text(incident.decision);
  return (
    <section className="legal-section" aria-labelledby="incident-decision-h">
      <h4 className="t-sm fw-b" id="incident-decision-h">
        해당 판단
      </h4>
      <dl className="legal-facts t-sm">
        <dt>판단</dt>
        <dd className="fw-b">{DETERMINATION_LABELS[decision] ?? '판단 내용을 읽지 못했습니다'}</dd>
        <dt>근거</dt>
        <dd className="legal-prose">{text(incident.decisionReason) || '—'}</dd>
        <dt>판단한 사람</dt>
        <dd>{text(incident.decidedBy) ? <StaffName accountId={text(incident.decidedBy)} /> : 'commander'}</dd>
        <dt>판단 시각</dt>
        <dd>{kstExact(text(incident.decidedAt))}</dd>
      </dl>
      <p className="hint">판단은 한 번만 기록합니다. 고칠 일이 생기면 사후 검토에 적습니다.</p>
    </section>
  );
}

function DeterminationForm({ can, busy, onDetermine }: { can: Availability; busy: boolean; onDetermine(outcome: string, reason: string): void }) {
  const [outcome, setOutcome] = useState('APPLICABLE');
  const [reason, setReason] = useState('');
  return (
    <section className="legal-section" aria-labelledby="incident-decide-h">
      <h4 className="t-sm fw-b" id="incident-decide-h">
        해당 판단
      </h4>
      {can.enabled ? (
        <form
          className="col"
          style={{ gap: 10 }}
          onSubmit={(e) => {
            e.preventDefault();
            onDetermine(outcome, reason);
          }}
        >
          <label className="field">
            <span className="label">판단</span>
            <select className="input" value={outcome} disabled={busy} onChange={(e) => setOutcome(e.target.value)}>
              {Object.entries(DETERMINATION_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">판단 사유</span>
            <textarea className="textarea legal-textarea" rows={3} maxLength={2000} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              판단을 기록합니다
            </button>
          </div>
          <p className="hint">판단은 한 번만 기록합니다. 기록한 뒤에 신고·통지를 기록할 수 있습니다.</p>
        </form>
      ) : (
        <p className="t-sm">{can.reason}</p>
      )}
    </section>
  );
}

const DUTY_BADGES: Readonly<Record<DutyRow['tone'], string>> = { ok: '', none: '', warn: ' badge-warning', danger: ' badge-danger', overdue: ' badge-danger' };

function DutyList({ duties }: { duties: readonly DutyRow[] }) {
  return (
    <ul className="legal-checklist t-sm">
      {duties.map((d) => (
        <li key={d.duty}>
          <span className="legal-grow">{d.label}</span>
          <span className={`badge${d.doneAt ? ' badge-success' : DUTY_BADGES[d.tone]}`}>{d.text}</span>
        </li>
      ))}
    </ul>
  );
}

const firstOpenDuty = (duties: readonly DutyRow[]): string => (duties.find((d) => !d.doneAt && d.dueAt !== null) ?? duties[0])?.duty ?? '';

function FilingForm({ duties, busy, onFile }: { duties: readonly DutyRow[]; busy: boolean; onFile(draft: FilingDraft): Promise<boolean> }) {
  const [draft, setDraft] = useState({ channel: '', doneAt: '', summary: '' });
  /** 고르지 않았으면 남은 의무 가운데 첫째 */
  const [chosenDuty, setChosenDuty] = useState<string | null>(null);
  const duty = chosenDuty ?? firstOpenDuty(duties);
  const put = (change: Partial<typeof draft>) => setDraft((prev) => ({ ...prev, ...change }));
  const send = async () => {
    if (!(await onFile({ ...draft, duty, doneAt: fromKstInput(draft.doneAt) ?? '' }))) return;
    // 적은 글이 남으면 다시 눌러 같은 신고를 한 줄 더 남기게 된다
    setDraft({ channel: '', doneAt: '', summary: '' });
    setChosenDuty(null);
  };
  return (
    <form
      className="col"
      style={{ gap: 10 }}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="legal-form-row">
        <label className="field">
          <span className="label">의무</span>
          <select className="input" value={duty} disabled={busy} onChange={(e) => setChosenDuty(e.target.value)}>
            {duties.map((d) => (
              <option key={d.duty} value={d.duty}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">기관·방법</span>
          <input className="input" maxLength={200} value={draft.channel} disabled={busy} onChange={(e) => put({ channel: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">수행 시각(KST)</span>
          <input className="input" type="datetime-local" value={draft.doneAt} disabled={busy} onChange={(e) => put({ doneAt: e.target.value })} />
        </label>
      </div>
      <label className="field">
        <span className="label">내용 요약(개인정보 원문 없이)</span>
        <textarea className="textarea legal-textarea" rows={3} maxLength={2000} value={draft.summary} disabled={busy} onChange={(e) => put({ summary: e.target.value })} />
      </label>
      <div>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          신고·통지 기록 추가하기
        </button>
      </div>
      <p className="hint">이미 한 신고와 통지를 적는 곳입니다. 여기에 적어도 기관이나 이용자에게 보내지지 않습니다.</p>
    </form>
  );
}

function FilingSection({ incident, duties, can, busy, onFile }: { incident: Incident; duties: readonly DutyRow[]; can: Availability; busy: boolean; onFile: IncidentPanelProps['onFile'] }) {
  const filings = arr(incident.filings);
  return (
    <section className="legal-section" aria-labelledby="incident-filings-h">
      <h4 className="t-sm fw-b" id="incident-filings-h">
        신고·통지 기록
      </h4>
      {filings.length === 0 ? <p className="t-sm muted">기록된 신고·통지가 없습니다.</p> : null}
      <ul className="legal-log t-sm">
        {filings.map((f, i) => (
          <li key={`${text(f.duty)}:${text(f.doneAt)}:${i}`}>
            <span className="fw-b">{dutyLabel(text(f.duty))}</span> · {text(f.channel)} · {kstExact(text(f.doneAt))}
            <span className="legal-line legal-prose">{text(f.summary)}</span>
          </li>
        ))}
      </ul>
      {can.enabled ? <FilingForm duties={duties} busy={busy} onFile={onFile} /> : <p className="hint">{can.reason}</p>}
    </section>
  );
}

/** 요약만 받는 역할(viewer·CS)이 보는 것. 의무가 무엇인지는 받지 않아 기한만 적는다 */
function SummaryText({ incident, nowMs }: { incident: Incident; nowMs: number }) {
  const due = deadlineView(text(incident.nextDueAt), nowMs);
  const dueText = due.tone === 'none' ? '남은 기한 없음' : due.tone === 'overdue' ? '바로 해야 할 신고·통지가 있습니다' : `${kstDateTime(text(incident.nextDueAt))}까지 · ${due.text}`;
  return (
    <>
      {incident.status === 'CLOSED' ? null : <p className="t-sm">가장 가까운 기한: {dueText}</p>}
      <p className="t-sm muted">건 요약만 보이는 역할입니다. 사고 내용·의무·통지 기록은 표시하지 않습니다.</p>
    </>
  );
}

export function IncidentPanel({ role, layout, incident, nowMs, busy, onDetermine, onFile, onClose }: IncidentPanelProps) {
  const isSummary = incident.view === 'SUMMARY';
  const can = actionAvailability({ role, tab: 'incidents', layout, view: isSummary ? 'SUMMARY' : 'FULL', detail: incident });
  const duties = incidentDutyView(incident, nowMs);
  const isPhone = layout === 'phone';
  const isClosed = incident.status === 'CLOSED';
  const hasNoDuty = incident.decision === 'NOT_APPLICABLE';
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <h3 className="t-md fw-b">{INCIDENT_KIND_LABELS[text(incident.kind)] ?? '보안 사고'}</h3>
        <span className={`badge${isClosed ? ' badge-success' : ' badge-warning'}`}>{incidentStatusLabel(incident)}</span>
      </div>
      {isSummary ? (
        <SummaryText incident={incident} nowMs={nowMs} />
      ) : (
        <>
          <IncidentBanner incident={incident} nowMs={nowMs} />
          <IncidentFacts incident={incident} nowMs={nowMs} />
          {text(incident.decidedAt) ? <DeterminationSummary incident={incident} /> : <DeterminationForm can={can.determine} busy={busy} onDetermine={onDetermine} />}
          <section className="legal-section" aria-labelledby="incident-duties-h">
            <h4 className="t-sm fw-b" id="incident-duties-h">
              의무별 기한
            </h4>
            {hasNoDuty ? <p className="t-sm">해당 없음으로 판단해 신고·통지할 의무가 없습니다.</p> : <DutyList duties={duties} />}
          </section>
          <FilingSection incident={incident} duties={duties} can={can.file} busy={busy} onFile={onFile} />
          {isClosed ? null : (
            <section className="legal-section" aria-labelledby="incident-close-h">
              <h4 className="t-sm fw-b" id="incident-close-h">
                종결
              </h4>
              <div className="row wrap" style={{ gap: 8 }}>
                <button className="btn btn-outline" type="button" disabled={!can.close.enabled || busy} onClick={onClose}>
                  보안 사고 종결하기
                </button>
                {can.close.reason ? <p className="hint">{can.close.reason}</p> : null}
              </div>
            </section>
          )}
          {isClosed || hasNoDuty ? null : <UserNoticePreview incidentKind={text(incident.kind)} awareAt={text(incident.awareAt)} />}
          {isPhone ? <BigScreenNote what="보안 사고 판단과 신고·통지 기록" /> : null}
        </>
      )}
    </div>
  );
}
