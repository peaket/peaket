// SCR-032 자료 요청 상세(FR-034, d5 §7.5). 점검표·원본·추출 범위·승인과 거부의 기록·제출 기록·보존을 보인다.
import { useState } from 'react';
import { BigScreenNote } from '@/features/screen-access';
import { kstDateTime, kstExact } from '@/shared/lib/kst';
import {
  actionAvailability,
  awaitsEvidenceBundle,
  CHECKLIST_LABELS,
  complianceStatusLabel,
  DATA_KIND_LABELS,
  deadlineView,
  documentRows,
  listViewOf,
  REQUESTER_LABELS,
  SUBJECT_KIND_LABELS,
  type ComplianceLayout,
  type ComplianceRole,
  type DocumentRow,
  type FileSource,
} from '../../model/compliance';
import { arr, obj, text } from '../../model/raw-values';
import type { OriginalKind } from '../../model/use-data-request-actions';
import { DocumentList, OriginalUpload } from './DocumentList';
import { type ExtractionScopeDraft, ExtractionSection, itemsText, periodText } from './ExtractionSection';
import { type SubmissionDraftInput, SubmissionSection } from './SubmissionSection';

type DataRequest = Record<string, unknown>;

const ORIGINAL_KINDS = [
  { value: 'OFFICIAL_LETTER', label: '자료 요청서 원본' },
  { value: 'COURT_WARRANT', label: '영장·법원 허가서' },
] as const satisfies readonly { value: OriginalKind; label: string }[];
const STATUS_BADGES: Readonly<Record<string, string>> = { REFUSED: ' badge-danger', SUBMITTED: ' badge-success' };
const DECISION_LABELS: Readonly<Record<string, string>> = { APPROVED: '승인', REJECTED_REVISE: '범위를 고쳐 다시 요청', REJECTED_DECLINE: '제공하지 않음', EXPIRED: '승인 대기 만료' };

export interface DataRequestPanelProps {
  role: ComplianceRole;
  layout: ComplianceLayout;
  request: DataRequest;
  nowMs: number;
  busy: boolean;
  downloadingId?: string | null;
  onDownload(doc: DocumentRow): void;
  onUpload(kind: OriginalKind, file: File): void;
  onExtract(scope: ExtractionScopeDraft): void;
  onApprove(fileSource: FileSource): void;
  /** 사유는 확인 창이 받는다 */
  onReject(outcome: 'REVISE' | 'DECLINE'): void;
  onSubmit(draft: SubmissionDraftInput): void;
  onDisposalDemand(note: string): void;
}

/** 접수로 돌아온 까닭. 마지막 판단이 만료나 다시 요청이면 무엇을 해야 하는지 알린다 */
function returnedText(request: DataRequest): string | null {
  const last = arr(request.decisions).at(-1);
  if (text(request.status) !== 'RECEIVED' || !last) return null;
  if (last.decision === 'EXPIRED') return '승인 대기가 끝나 접수 상태로 돌아갔습니다. 범위를 확인하고 다시 요청해 주세요';
  return last.decision === 'REJECTED_REVISE' ? `범위를 고쳐 다시 요청해 달라고 돌아왔습니다. 사유: ${text(last.reason) || '없음'}` : null;
}

/** 제출 기한. 이미 냈거나 내지 않기로 한 요청에는 남은 시간을 세지 않는다 */
function dueText(request: DataRequest, nowMs: number): string {
  const due = `제출 기한 ${kstDateTime(text(request.dueAt))}`;
  const isDone = ['SUBMITTED', 'REFUSED'].includes(text(request.status));
  return isDone ? due : `${due} · ${deadlineView(text(request.dueAt), nowMs).text}`;
}

function RequestFacts({ request }: { request: DataRequest }) {
  const subjects = arr(request.subjects);
  return (
    <dl className="legal-facts t-sm">
      <dt>접수 시각</dt>
      <dd>{kstExact(text(request.receivedAt))}</dd>
      <dt>법적 근거</dt>
      <dd>{text(request.legalBasis) || '—'}</dd>
      <dt>요청 목적</dt>
      <dd className="legal-prose">{text(request.purpose) || '—'}</dd>
      <dt>대상자</dt>
      <dd>
        {subjects.length === 0
          ? '보관 기한이 지나 지웠습니다'
          : subjects.map((subject, i) => (
              <span key={`${text(subject.kind)}:${text(subject.value)}:${i}`} className="legal-line">
                {SUBJECT_KIND_LABELS[text(subject.kind)] ?? '식별값'} {text(subject.value)}
              </span>
            ))}
      </dd>
      <dt>요청 범위</dt>
      <dd>{itemsText(request.dataItems)}</dd>
      <dt>대상 기간</dt>
      <dd>{periodText(request.periodFrom, request.periodTo)}</dd>
      {text(request.note) ? (
        <>
          <dt>메모</dt>
          <dd className="legal-prose">{text(request.note)}</dd>
        </>
      ) : null}
      {text(request.retainUntil) ? (
        <>
          <dt>보존 끝</dt>
          <dd>{kstExact(text(request.retainUntil))}</dd>
        </>
      ) : null}
    </dl>
  );
}

function ChecklistResult({ request }: { request: DataRequest }) {
  // 이 칸이 생기기 전 서버의 답에는 없다. 확인하지 않은 것으로 보이지 않게 그리지 않는다
  if (!request.checklist) return null;
  const checklist = obj(request.checklist);
  return (
    <section className="legal-section" aria-labelledby="request-check-h">
      <h4 className="t-sm fw-b" id="request-check-h">
        법적 요건 점검표
      </h4>
      <ul className="legal-checklist t-sm">
        {Object.entries(CHECKLIST_LABELS).map(([key, label]) => (
          <li key={key}>
            <span className={`badge${checklist[key] === true ? ' badge-success' : ''}`}>{checklist[key] === true ? '확인함' : '아님'}</span>
            {label}
          </li>
        ))}
      </ul>
    </section>
  );
}

function DecisionLog({ request }: { request: DataRequest }) {
  const decisions = arr(request.decisions);
  if (decisions.length === 0) return null;
  return (
    <section className="legal-section" aria-labelledby="request-decisions-h">
      <h4 className="t-sm fw-b" id="request-decisions-h">
        승인·거부 기록
      </h4>
      <ul className="legal-log t-sm">
        {decisions.map((d, i) => (
          <li key={`${text(d.decidedAt)}:${i}`}>
            <span className="fw-b">{DECISION_LABELS[text(d.decision)] ?? '그 밖의 판단'}</span> · {d.deciderRole === 'system' ? '시스템' : 'commander'} · {kstExact(text(d.decidedAt))}
            {text(d.reason) && d.decision !== 'EXPIRED' ? <span className="legal-line legal-prose">사유: {text(d.reason)}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function EmergencySection({ request, canDemand, busy, onDisposalDemand }: { request: DataRequest; canDemand: boolean; busy: boolean; onDisposalDemand(note: string): void }) {
  const [note, setNote] = useState('');
  const emergency = obj(request.emergency);
  if (!text(emergency.basis)) return null;
  const hasWarrant = emergency.warrantReceived === true;
  const demandedAt = text(emergency.disposalDemandedAt);
  return (
    <section className="legal-section" aria-labelledby="request-emergency-h">
      <h4 className="t-sm fw-b" id="request-emergency-h">
        허가서 없이 온 긴급 요청
      </h4>
      <p className="t-sm">{emergency.basis === 'LIFE_THREAT' ? '생명·신체의 급박한 위험' : '그 밖의 긴급 사유. commander가 이 건의 사유를 보고 판단합니다'}</p>
      <p className="t-sm">{hasWarrant ? '법원 허가서 원본이 올라왔습니다' : '법원 허가서가 아직 없습니다. 오면 위 원본 칸에 올려 주세요'}</p>
      {demandedAt ? (
        <p className="t-sm">
          폐기 요구 기록: {kstExact(demandedAt)} · {text(emergency.disposalNote)}
        </p>
      ) : null}
      {!demandedAt && !hasWarrant && canDemand ? (
        <form
          className="col"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            onDisposalDemand(note);
          }}
        >
          <label className="field">
            <span className="label">폐기를 요구한 방법과 받은 부서</span>
            <textarea className="textarea legal-textarea" value={note} maxLength={2000} disabled={busy} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div>
            <button className="btn btn-outline" type="submit" disabled={busy}>
              폐기 요구 기록
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

export function DataRequestPanel({ role, layout, request, nowMs, busy, downloadingId, onDownload, onUpload, onExtract, onApprove, onReject, onSubmit, onDisposalDemand }: DataRequestPanelProps) {
  const view = listViewOf(request);
  const can = actionAvailability({ role, tab: 'requests', layout, view, detail: request });
  const status = text(request.status);
  const isPhone = layout === 'phone';
  const documents = documentRows(request.documents);
  const originals = documents.filter((d) => d.kind !== 'SUBMISSION_FILE').map((d) => (d.kind === 'OFFICIAL_LETTER' ? { ...d, label: '자료 요청서 원본' } : d));
  const returned = returnedText(request);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="col" style={{ gap: 2 }}>
          <h3 className="t-md fw-b">{text(request.agencyName) || '기관 이름 없음'}</h3>
          <span className="t-xs muted">
            {DATA_KIND_LABELS[text(request.kind)] ?? '자료 종류 확인 필요'} · {REQUESTER_LABELS[text(request.requester)] ?? '기관 종류 확인 필요'}
          </span>
          <span className="t-sm">{dueText(request, nowMs)}</span>
        </div>
        <span className={`badge${STATUS_BADGES[status] ?? ' badge-warning'}`}>{complianceStatusLabel('data', status)}</span>
      </div>
      {view === 'SUMMARY' ? (
        <p className="t-sm muted">건 요약만 보이는 역할입니다. 대상자·범위·제출 파일은 표시하지 않습니다.</p>
      ) : (
        <>
          {returned ? (
            <div className="banner banner-warning" role="status">
              <div className="banner-body">{returned}</div>
            </div>
          ) : null}
          {text(request.refusalReason) ? (
            <div className="banner banner-danger" role="status">
              <div className="banner-body">제공하지 않은 사유: {text(request.refusalReason)}</div>
            </div>
          ) : null}
          <RequestFacts request={request} />
          <ChecklistResult request={request} />
          <section className="legal-section" aria-labelledby="request-docs-h">
            <h4 className="t-sm fw-b" id="request-docs-h">
              요청서·허가서 원본
            </h4>
            {originals.length === 0 ? <p className="t-sm muted">올린 원본이 없습니다. 승인하는 commander가 원본을 보고 판단합니다.</p> : <DocumentList documents={originals} downloadingId={downloadingId} onDownload={onDownload} />}
            {can.upload.enabled ? <OriginalUpload kinds={ORIGINAL_KINDS} busy={busy} onUpload={onUpload} /> : null}
          </section>
          <ExtractionSection request={request} can={can} isPhone={isPhone} isWaitingBundle={awaitsEvidenceBundle(request)} nowMs={nowMs} busy={busy} onExtract={onExtract} onApprove={onApprove} onReject={onReject} />
          <DecisionLog request={request} />
          <SubmissionSection request={request} files={documents.filter((d) => d.kind === 'SUBMISSION_FILE')} canSubmit={can.submit.enabled} busy={busy} downloadingId={downloadingId} onDownload={onDownload} onSubmit={onSubmit} />
          <EmergencySection request={request} canDemand={status === 'SUBMITTED' && can.upload.enabled} busy={busy} onDisposalDemand={onDisposalDemand} />
          {isPhone ? <BigScreenNote what="원본 올리기와 추출 요청·승인·제출 기록" /> : null}
        </>
      )}
    </div>
  );
}
