// SCR-066 [승인 업무 만들기] 대화상자(d5 §7.14 → SCR-046). 주문·표 줄에서 열면 대상이 정해져 있고, 맨 아래 단추에서 열면 대상을 고른다.
// 금액은 사람이 셈하지 않는다: 전액 환급은 서버가 셈한 남은 금액을 그대로 쓰고, 재량 면제만 그 안에서 적는다.
import { useId, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { REQUEST_REASONS, type RequestKind } from '@/entities/approval/reason';
import { Overlay } from '@/shared/ui/Overlay';
import { blockedByBasis, REASON_MAX, REQUEST_KINDS, requestBodyOf, requestKindsFor, WAIVER_TWO_PERSON_OVER_WON, type EvidenceKind, type RefundBasis, type RequestInput, type RequestTarget } from '../model/approval-request';
import { problemOf, wonText } from '../model/fans';
import { refundBasisQuery } from '../model/fans-api';
import { useApprovalRequest } from '../model/use-approval-request';

export interface ApprovalRequestDialogProps {
  accountId: string;
  role: string;
  /** 줄에서 열었으면 그 줄의 대상 */
  target: RequestTarget | null;
  /** 맨 아래 단추에서 열었을 때 고를 대상 */
  candidates: readonly RequestTarget[];
  isLoadingCandidates: boolean;
  onClose(): void;
}

const firstReason = (kind: RequestKind): string => {
  const reasons = REQUEST_REASONS[kind];
  return reasons.length === 1 ? reasons[0]!.code : '';
};

export function ApprovalRequestDialog({ accountId, role, target, candidates, isLoadingCandidates, onClose }: ApprovalRequestDialogProps) {
  const titleId = useId();
  const kinds = requestKindsFor(role);
  const [input, setInput] = useState<RequestInput>(() => {
    const kind = kinds[0] ?? 'SYSTEM_FAULT_REFUND';
    return { kind, target, amount: '', reasonCode: firstReason(kind), reasonText: '', evidence: 'NONE', documentName: '' };
  });
  const { send, isBusy, error, setError, createdId } = useApprovalRequest();
  const orderId = input.target?.type === 'order' ? input.target.id : null;
  const basisRead = useQuery({ ...refundBasisQuery(accountId, orderId ?? ''), enabled: orderId !== null });
  const basis = orderId !== null && !basisRead.isFetching ? (basisRead.data ?? null) : null;
  const change = (next: Partial<RequestInput>) => {
    setError(null);
    setInput((old) => ({ ...old, ...next }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    const request = requestBodyOf(input, basis, Date.now());
    if (!request.ok) {
      setError(request.text);
      return;
    }
    const { isBasisStale } = await send(request.body);
    if (isBasisStale) void basisRead.refetch();
  };

  const close = () => (isBusy ? undefined : onClose());

  if (createdId) {
    return (
      <Overlay onClose={onClose}>
        <section className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
          <h2 className="dialog-title" id={titleId}>
            승인 업무를 만들었습니다
          </h2>
          <p className="t-sm" role="status">
            {input.kind === 'TRANSFER_RECLAIM' ? '받은 분에게 소명 기회를 알리고 하루가 지난 뒤부터 commander가 승인할 수 있습니다.' : '요청하지 않은 CS 책임자가 승인하면 환급합니다.'}
          </p>
          <div className="dialog-actions">
            <button className="btn btn-outline" type="button" onClick={onClose}>
              닫기
            </button>
            <Link className="btn btn-primary" to={`/cs/approvals/${createdId}`}>
              승인 업무 열기
            </Link>
          </div>
        </section>
      </Overlay>
    );
  }

  return (
    <Overlay onClose={close}>
      <form className="dialog cs-fan-request" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id={titleId}>
          승인 업무 만들기
        </h2>
        {target ? (
          <p className="t-sm">
            대상 <strong>{target.label}</strong>
          </p>
        ) : (
          <TargetField target={input.target} candidates={candidates} isLoading={isLoadingCandidates} onSelect={(next) => change({ target: next })} />
        )}
        <KindField kinds={kinds} kind={input.kind} onSelect={(kind) => change({ kind, reasonCode: firstReason(kind), amount: '', evidence: 'NONE' })} />
        {orderId !== null ? (
          <BasisField input={input} basis={basis} isPending={basisRead.isFetching} status={basisRead.error ? problemOf(basisRead.error).status : null} onRetry={() => void basisRead.refetch()} onAmount={(amount) => change({ amount })} />
        ) : null}
        <ReasonFields input={input} onChange={change} />
        {input.kind === 'TRANSFER_RECLAIM' ? <p className="t-xs muted">만들면 받은 분에게 바로 알리고 하루 이상 소명할 시간을 줍니다. 입장이 시작되면 회수할 수 없습니다.</p> : <EvidenceFields input={input} onChange={change} />}
        {error ? (
          <p className="banner banner-danger" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={close} disabled={isBusy}>
            취소
          </button>
          <button className="btn btn-primary" type="submit" disabled={isBusy}>
            {isBusy ? '만드는 중…' : '승인 업무 만들기'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function TargetField({ target, candidates, isLoading, onSelect }: { target: RequestTarget | null; candidates: readonly RequestTarget[]; isLoading: boolean; onSelect(next: RequestTarget | null): void }) {
  if (isLoading)
    return (
      <p className="t-sm muted" role="status">
        고를 수 있는 대상을 불러오는 중…
      </p>
    );
  if (candidates.length === 0)
    return (
      <p className="t-sm" role="status">
        이 계정에는 승인 업무를 만들 수 있는 주문이나 표가 없습니다.
      </p>
    );
  return (
    <label className="field">
      <span className="field-label">대상</span>
      <select className="input" value={target?.id ?? ''} onChange={(e) => onSelect(candidates.find((c) => c.id === e.target.value) ?? null)}>
        <option value="">골라 주세요</option>
        {candidates.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function KindField({ kinds, kind, onSelect }: { kinds: readonly RequestKind[]; kind: RequestKind; onSelect(kind: RequestKind): void }) {
  const name = useId();
  return (
    <fieldset className="col" style={{ gap: 8, border: 0, margin: 0, padding: 0 }}>
      <legend className="field-label">종류</legend>
      {REQUEST_KINDS.filter((k) => kinds.includes(k.kind)).map((k) => (
        <label key={k.kind} className="check-row">
          <input className="rd" type="radio" name={name} checked={kind === k.kind} onChange={() => onSelect(k.kind)} />
          <span className="col">
            <strong className="t-sm fw-b">{k.label}</strong>
            <span className="t-xs muted">{k.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

interface BasisFieldProps {
  input: RequestInput;
  basis: RefundBasis | null;
  isPending: boolean;
  /** 읽지 못했으면 그 상태 코드 */
  status: number | null;
  onRetry(): void;
  onAmount(amount: string): void;
}

function BasisField({ input, basis, isPending, status, onRetry, onAmount }: BasisFieldProps) {
  if (isPending)
    return (
      <p className="t-sm muted" role="status">
        남은 환급액을 확인하는 중…
      </p>
    );
  if (basis === null)
    return (
      <div className="banner banner-danger" role="alert">
        <span className="banner-body">{status === 404 ? '이 주문의 환급 정보를 찾지 못했습니다.' : '남은 환급액을 확인하지 못했습니다. 확인한 뒤에 만들 수 있습니다.'}</span>
        <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
          다시 확인
        </button>
      </div>
    );
  const blocked = blockedByBasis(input.kind, basis, Date.now());
  if (blocked)
    return (
      <p className="banner banner-warning" role="alert">
        {blocked}
      </p>
    );
  if (input.kind !== 'DISCRETIONARY_WAIVER')
    return (
      <p className="t-sm">
        환급할 금액 <strong className="num">{wonText(basis.refundableAmount)}</strong> <span className="muted">(이 주문에 남은 금액 전부)</span>
      </p>
    );
  return (
    <label className="field">
      <span className="field-label">면제할 금액(원)</span>
      <input className="input" inputMode="numeric" value={input.amount} onChange={(e) => onAmount(e.target.value)} />
      <span className="hint">
        남은 환급액은 {wonText(basis.refundableAmount)}입니다. {wonText(WAIVER_TWO_PERSON_OVER_WON)}을 넘거나 같은 팬의 90일 안 두 번째 면제면 commander의 승인도 필요합니다.
      </span>
    </label>
  );
}

function ReasonFields({ input, onChange }: { input: RequestInput; onChange(next: Partial<RequestInput>): void }) {
  const reasons = REQUEST_REASONS[input.kind];
  return (
    <>
      {reasons.length > 1 ? (
        <label className="field">
          <span className="field-label">사유</span>
          <select className="input" value={input.reasonCode} onChange={(e) => onChange({ reasonCode: e.target.value })}>
            <option value="">골라 주세요</option>
            {reasons.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="field">
        <span className="field-label">확인한 사실과 근거</span>
        <textarea className="textarea" rows={3} maxLength={REASON_MAX} value={input.reasonText} onChange={(e) => onChange({ reasonText: e.target.value })} />
        <span className="hint">승인하는 분이 이 글을 보고 판단합니다. 이름·연락처·병명 같은 개인정보는 적지 않습니다.</span>
      </label>
    </>
  );
}

function EvidenceFields({ input, onChange }: { input: RequestInput; onChange(next: Partial<RequestInput>): void }) {
  const isRequired = input.kind === 'MINOR_CONTRACT_CANCEL';
  return (
    <>
      <label className="field">
        <span className="field-label">확인한 증빙{isRequired ? '' : '(선택)'}</span>
        <select className="input" value={input.evidence} onChange={(e) => onChange({ evidence: e.target.value as EvidenceKind })}>
          <option value="NONE">{isRequired ? '골라 주세요' : '없음'}</option>
          <option value="PHONE">휴대폰 본인확인 대조</option>
          <option value="DOCUMENT">서류를 화면으로 확인</option>
        </select>
        <span className="hint">확인한 종류만 남깁니다. 서류 사본은 받거나 저장하지 않습니다.</span>
      </label>
      {input.evidence === 'DOCUMENT' ? (
        <label className="field">
          <span className="field-label">서류의 종류</span>
          <input className="input" value={input.documentName} maxLength={100} placeholder="예: 가족관계증명서, 진단서" onChange={(e) => onChange({ documentName: e.target.value })} />
        </label>
      ) : null}
    </>
  );
}
