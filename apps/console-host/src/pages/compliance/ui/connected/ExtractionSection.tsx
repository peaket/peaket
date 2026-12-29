// SCR-032 자료 요청의 ⑤ 최소 범위 추출(d5 §7.5): 범위를 골라 요청하고, 요청자가 아닌 commander가 승인하거나 돌려보낸다.
import { consoleRoleLabel } from '@peaket/ds/console-roles';
import { useState } from 'react';
import { kstDateTime, kstExact } from '@/shared/lib/kst';
import { fromKstInput, toKstInput } from '@/shared/lib/kst-input';
import { canUseEvidenceBundle, DATA_ITEM_LABELS, deadlineView, type Availability, type ComplianceAction, type FileSource } from '../../model/compliance';
import { obj, text } from '../../model/raw-values';
import { CopyButton } from './CopyButton';

type DataRequest = Record<string, unknown>;
export interface ExtractionScopeDraft {
  dataItems: string[];
  periodFrom?: string;
  periodTo?: string;
  reason: string;
}

const names = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const itemLabel = (item: string): string => DATA_ITEM_LABELS[item] ?? '그 밖의 자료';
export const itemsText = (items: unknown): string => names(items).map(itemLabel).join(', ') || '—';
/** 기간이 없는 요청은 전체다. 한쪽만 있으면 없는 쪽이 열려 있다 */
export function periodText(from: unknown, to: unknown): string {
  if (!text(from) && !text(to)) return '기간을 정하지 않음';
  return `${text(from) ? kstExact(text(from)) : '처음'} ~ ${text(to) ? kstExact(text(to)) : '지금'}`;
}

function ScopeForm({ request, busy, onExtract }: { request: DataRequest; busy: boolean; onExtract(scope: ExtractionScopeDraft): void }) {
  const [items, setItems] = useState<string[]>([]);
  const [period, setPeriod] = useState({ from: '', to: '' });
  const [reason, setReason] = useState('');
  const bounds = { min: toKstInput(text(request.periodFrom)) || undefined, max: toKstInput(text(request.periodTo)) || undefined };
  const send = () => {
    const from = fromKstInput(period.from);
    const to = fromKstInput(period.to);
    onExtract({ dataItems: items, reason, ...(from ? { periodFrom: from } : {}), ...(to ? { periodTo: to } : {}) });
  };
  return (
    <form
      className="col"
      style={{ gap: 10 }}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <p className="hint">요청서에 없는 항목과 대상자는 더할 수 없습니다. 행 수는 서버가 센 값입니다.</p>
      <fieldset className="legal-checks" disabled={busy}>
        <legend className="label">뽑을 자료 항목</legend>
        {names(request.dataItems).map((item) => (
          <label key={item} className="check-row">
            <input className="cb" type="checkbox" checked={items.includes(item)} onChange={(e) => setItems((prev) => (e.target.checked ? [...prev, item] : prev.filter((x) => x !== item)))} />
            {itemLabel(item)}
          </label>
        ))}
      </fieldset>
      <div className="legal-form-row">
        <label className="field">
          <span className="label">뽑을 기간의 시작(KST)</span>
          <input className="input" type="datetime-local" {...bounds} value={period.from} disabled={busy} onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))} />
        </label>
        <label className="field">
          <span className="label">뽑을 기간의 끝(KST)</span>
          <input className="input" type="datetime-local" {...bounds} value={period.to} disabled={busy} onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))} />
        </label>
      </div>
      <p className="hint">비워 두면 요청서의 기간을 그대로 씁니다. 요청서의 기간: {periodText(request.periodFrom, request.periodTo)}</p>
      <label className="field">
        <span className="label">이 범위가 꼭 필요한 이유(사유)</span>
        <textarea className="textarea legal-textarea" rows={3} value={reason} maxLength={2000} disabled={busy} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          추출 요청
        </button>
      </div>
      <p className="hint">요청하기 전에 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다. 요청한 분이 아닌 총괄 책임자가 승인한 뒤에만 자료를 뽑습니다.</p>
    </form>
  );
}

/** 지금 걸려 있는 추출 요청의 범위. 승인하는 사람이 보고 판단한다 */
function RequestedScope({ extraction }: { extraction: DataRequest }) {
  const counts = Object.entries(obj(extraction.rowCounts));
  return (
    <dl className="legal-facts t-sm">
      <dt>뽑을 항목</dt>
      <dd>{itemsText(extraction.dataItems)}</dd>
      <dt>뽑을 기간</dt>
      <dd>{text(extraction.periodFrom) || text(extraction.periodTo) ? periodText(extraction.periodFrom, extraction.periodTo) : '요청서의 기간 그대로'}</dd>
      <dt>뽑힐 행 수</dt>
      <dd>{counts.length > 0 ? counts.map(([item, n]) => `${itemLabel(item)} ${Number(n).toLocaleString('ko-KR')}행`).join(', ') : '세지 못했습니다'}</dd>
      <dt>필요한 이유</dt>
      <dd className="legal-prose">{text(extraction.reason) || '—'}</dd>
      <dt>요청</dt>
      <dd>
        {extraction.requestedBySelf === true ? '내가 요청함' : `${consoleRoleLabel(text(extraction.requesterRole)) ?? '운영자'}가 요청함`}
        {text(extraction.requestedAt) ? ` · ${kstExact(text(extraction.requestedAt))}` : ''}
      </dd>
    </dl>
  );
}

function ApprovalForm({ request, can, busy, nowMs, onApprove, onReject }: { request: DataRequest; can: Record<ComplianceAction, Availability>; busy: boolean; nowMs: number; onApprove(fileSource: FileSource): void; onReject(outcome: 'REVISE' | 'DECLINE'): void }) {
  const extraction = obj(request.extraction);
  const [chosenSource, setChosenSource] = useState<FileSource>('EXTRACTION');
  const isBundleAllowed = canUseEvidenceBundle(names(extraction.dataItems));
  const fileSource: FileSource = isBundleAllowed ? chosenSource : 'EXTRACTION';
  const expiresAt = text(extraction.approvalExpiresAt);
  const isLocked = !can.approve.enabled || busy;
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="banner banner-warning" role="status">
        <div className="banner-body">
          <span className="banner-title">
            승인 대기{expiresAt ? ` · ${kstDateTime(expiresAt)}까지 · ${deadlineView(expiresAt, nowMs).text}` : ''}
          </span>
          승인 대기는 24시간이나 제출 기한 가운데 이른 때에 끝나 접수로 돌아갑니다.
        </div>
      </div>
      <fieldset className="legal-checks" disabled={isLocked}>
        <legend className="label">제출 파일을 만드는 방법</legend>
        <label className="check-row">
          <input className="rd" type="radio" name="fileSource" checked={fileSource === 'EXTRACTION'} onChange={() => setChosenSource('EXTRACTION')} />
          자동 추출: 승인하면 바로 운영 자료에서 뽑습니다
        </label>
        <label className="check-row">
          <input className="rd" type="radio" name="fileSource" checked={fileSource === 'EVIDENCE_BUNDLE'} disabled={!isBundleAllowed} onChange={() => setChosenSource('EVIDENCE_BUNDLE')} />
          증거 묶음: 부정 거래 조사의 사건에서 내보낸 파일을 냅니다
        </label>
        {isBundleAllowed ? null : <p className="hint">구매자 정보나 통신이용자정보가 든 요청은 자동 추출로만 낼 수 있습니다.</p>}
      </fieldset>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-primary" type="button" disabled={isLocked} onClick={() => onApprove(fileSource)}>
          승인
        </button>
        <button className="btn btn-outline" type="button" disabled={!can.reject.enabled || busy} onClick={() => onReject('REVISE')}>
          범위를 고쳐 다시 요청
        </button>
        <button className="btn btn-danger" type="button" disabled={!can.reject.enabled || busy} onClick={() => onReject('DECLINE')}>
          제공하지 않음
        </button>
      </div>
      <p className="hint">
        {can.approve.reason ?? '승인하기 전에 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다. 다시 요청과 제공하지 않음은 사유를 적습니다. 승인하면 시스템이 고른 범위의 행만 뽑아 제출 파일을 만듭니다.'}
      </p>
    </div>
  );
}

function BundleWaiting({ request, can, busy, onSwitch }: { request: DataRequest; can: Record<ComplianceAction, Availability>; busy: boolean; onSwitch(): void }) {
  const requestId = text(request.requestId);
  return (
    <div className="col" style={{ gap: 8 }}>
      <p className="t-sm" role="status">
        증거 묶음을 기다리고 있습니다. 부정 거래 조사의 사건에서 증거 묶음을 &apos;기관 제출&apos;로 내보낼 때 이 자료 요청 번호를 적어 주세요.
      </p>
      <div className="row wrap" style={{ gap: 8 }}>
        <span className="mono t-xs legal-hash">{requestId}</span>
        <CopyButton value={requestId} label="자료 요청 번호" />
      </div>
      <div>
        <button className="btn btn-outline" type="button" disabled={!can.switchToExtraction.enabled || busy} onClick={onSwitch}>
          자동 추출로 바꾸기
        </button>
      </div>
      {can.switchToExtraction.reason ? <p className="hint">{can.switchToExtraction.reason}</p> : null}
    </div>
  );
}

export interface ExtractionSectionProps {
  request: DataRequest;
  can: Record<ComplianceAction, Availability>;
  isPhone: boolean;
  isWaitingBundle: boolean;
  nowMs: number;
  busy: boolean;
  onExtract(scope: ExtractionScopeDraft): void;
  onApprove(fileSource: FileSource): void;
  onReject(outcome: 'REVISE' | 'DECLINE'): void;
}

export function ExtractionSection({ request, can, isPhone, isWaitingBundle, nowMs, busy, onExtract, onApprove, onReject }: ExtractionSectionProps) {
  const status = text(request.status);
  const extraction = request.extraction ? obj(request.extraction) : null;
  return (
    <section className="legal-section" aria-labelledby="request-extract-h">
      <h4 className="t-sm fw-b" id="request-extract-h">
        최소 범위 추출
      </h4>
      {extraction ? <RequestedScope extraction={extraction} /> : null}
      {status === 'RECEIVED' && !isPhone ? <ScopeForm request={request} busy={busy} onExtract={onExtract} /> : null}
      {status === 'RECEIVED' && isPhone ? <p className="t-sm muted">아직 추출을 요청하지 않았습니다.</p> : null}
      {status === 'PENDING_APPROVAL' && !isPhone ? <ApprovalForm request={request} can={can} busy={busy} nowMs={nowMs} onApprove={onApprove} onReject={onReject} /> : null}
      {isWaitingBundle ? <BundleWaiting request={request} can={can} busy={busy} onSwitch={() => onApprove('EXTRACTION')} /> : null}
      {status === 'APPROVED' && !isWaitingBundle ? (
        <p className="t-sm" role="status">
          승인했습니다. 고른 범위로 제출 파일을 만드는 중이고, 만들지 못하면 자동으로 다시 뽑습니다. 상세를 다시 읽으면 만들어졌는지 보입니다.
        </p>
      ) : null}
    </section>
  );
}
