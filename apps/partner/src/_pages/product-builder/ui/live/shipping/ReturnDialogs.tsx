'use client';
// 반품 도착 확인과 거절(POL-016, openapi createPartnerMerchOrderItemArrivalConfirmation·…Rejection).
// 멱등 키는 화면이 들고 있어, 답을 잃고 창을 닫았다가 다시 해도 처음 키를 쓴다.
import { useState } from 'react';
import { confirmArrival, rejectArrival, type ArrivalRejection, type MerchOrderItem } from '@/shared/api/partner-live';
import { isAnswerLost, isConflict } from '@/shared/api/problem';
import type { AttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { Modal } from '@/shared/ui/Modal';
import { RETURN_REASON_LABEL, checkRejection, itemText, lostText, refusalText, type RejectionCheck } from '../../../model/shipping-live';
import { NoticeBanner, type Notice } from '../NoticeBanner';

/** 두 창이 받는 값이 같다 */
export interface ArrivalDialogProps {
  item: MerchOrderItem;
  keys: AttemptKeys;
  refresh: () => Promise<readonly MerchOrderItem[] | null>;
  say: (notice: Notice | null) => void;
  onClose: () => void;
}

export type RejectionDialogProps = ArrivalDialogProps;

const ARRIVED: Notice = { kind: 'ok', text: '반품 도착을 확인했습니다. PEAKET이 3영업일 안에 환급합니다.' };
const REJECTED: Notice = { kind: 'ok', text: '반품을 거절했습니다. PEAKET이 분쟁으로 접수해 확인합니다.' };

/** 답을 잃었거나 상태가 바뀐 뒤 다시 읽어 보니 하려던 일이 이미 돼 있는가 */
async function isAlreadyDone({ item, refresh }: ArrivalDialogProps, e: unknown, wanted: MerchOrderItem['status']): Promise<boolean> {
  if (!isAnswerLost(e) && !isConflict(e)) return false;
  const now = (await refresh())?.find((x) => x.itemId === item.itemId);
  return isAnswerLost(e) && now?.status === wanted;
}

export function ArrivalDialog(props: ArrivalDialogProps) {
  const { item, keys, refresh, say, onClose } = props;
  const { isSending, send } = useSending();
  const [isBuyerPaid, setIsBuyerPaid] = useState(false);

  async function confirm() {
    say(null);
    try {
      await keys.send(`arrive ${item.itemId}`, String(isBuyerPaid), (key) => confirmArrival(item.itemId, isBuyerPaid, key));
    } catch (e) {
      onClose();
      say({ kind: 'error', text: isAnswerLost(e) ? lostText(e, '반품 도착 확인') : refusalText(e, '반품 도착을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.') });
      if (await isAlreadyDone(props, e, 'RETURN_RECEIVED')) say(ARRIVED);
      return;
    }
    onClose();
    say(ARRIVED);
    void refresh();
  }

  return (
    <ConfirmDialog title="반품이 도착했습니까?" confirmLabel="도착 확인하기" isBusy={isSending} onConfirm={() => void send(confirm)} onCancel={onClose}>
      <p className="fw-b">{itemText(item)}</p>
      <p className="muted">주문 {item.orderNumber}</p>
      <p>확인하면 구매자에게 환급이 시작되고, 그 뒤에는 거절할 수 없습니다. 상품을 받아 살펴본 뒤에 눌러 주세요. 훼손됐거나 사용한 흔적이 있으면 이 창을 닫고 [ 거절 ]을 눌러 주세요.</p>
      {item.returnReason === 'CHANGE_OF_MIND' ? (
        <label className="check-row" style={{ alignItems: 'flex-start' }}>
          <input className="cb" type="checkbox" checked={isBuyerPaid} disabled={isSending} onChange={(e) => setIsBuyerPaid(e.target.checked)} />
          <span>구매자가 반품 택배비를 직접 냈습니다. 환급액에서 반품 배송비를 빼지 않습니다</span>
        </label>
      ) : null}
    </ConfirmDialog>
  );
}

const REJECT_REASONS: readonly { code: ArrivalRejection['reasonCode']; label: string; law: string }[] = [
  { code: 'DAMAGED_BY_BUYER', label: '구매자 책임의 훼손', law: '전자상거래법 §17②1호' },
  { code: 'VALUE_LOST_BY_USE', label: '사용으로 가치가 현저히 줄어듦', law: '전자상거래법 §17②2호' },
];

export function RejectionDialog(props: RejectionDialogProps) {
  const { item, keys, refresh, say, onClose } = props;
  const { isSending, send } = useSending();
  const [reasonCode, setReasonCode] = useState<ArrivalRejection['reasonCode'] | null>(null);
  const [evidence, setEvidence] = useState('');
  const [errors, setErrors] = useState<RejectionCheck['errors']>({});
  const [failure, setFailure] = useState<Notice | null>(null);

  function finish() {
    onClose();
    say(REJECTED);
  }

  async function reject() {
    const check = checkRejection(reasonCode ?? '', evidence);
    setErrors(check.errors);
    if (!check.ok || reasonCode === null) return;
    const body = { reasonCode, evidence: evidence.trim() };
    say(null);
    setFailure(null);
    try {
      await keys.send(`reject ${item.itemId}`, JSON.stringify(body), (key) => rejectArrival(item.itemId, body, key));
    } catch (e) {
      // 적은 근거를 잃지 않게 창을 둔다
      setFailure({ kind: 'error', text: isAnswerLost(e) ? lostText(e, '반품 거절') : refusalText(e, '반품을 거절하지 못했습니다. 잠시 뒤 다시 시도해 주세요.') });
      if (await isAlreadyDone(props, e, 'DISPUTED')) finish();
      return;
    }
    finish();
    void refresh();
  }

  return (
    <Modal id="return-reject-live" defaultOpen labelledBy="rj-t" describedBy="rj-d" maxWidth={500} persistent={isSending} onClose={onClose}>
      <h2 className="dialog-title" id="rj-t">
        반품 거절
      </h2>
      <p className="t-sm muted" id="rj-d">
        주문 {item.orderNumber} · {itemText(item)} · 반품 사유 {item.returnReason ? RETURN_REASON_LABEL[item.returnReason] : '—'}
      </p>
      <NoticeBanner notice={failure} />
      <fieldset className="col" style={{ gap: 8 }} role="radiogroup" aria-labelledby="rj-code-l" aria-describedby={errors.reasonCode ? 'rj-code-e' : undefined}>
        <legend className="label" id="rj-code-l" style={{ marginBottom: 8 }}>
          거절 사유 (필수)
        </legend>
        {REJECT_REASONS.map((r) => (
          <label key={r.code} className="check-row" style={{ alignItems: 'flex-start' }}>
            <input className="rd" type="radio" name="rj-code" checked={reasonCode === r.code} onChange={() => setReasonCode(r.code)} />
            <span className="col" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{r.label}</span>
              <span className="t-xs muted">{r.law}</span>
            </span>
          </label>
        ))}
        {errors.reasonCode ? (
          <span className="error-msg" id="rj-code-e">
            {errors.reasonCode}
          </span>
        ) : null}
      </fieldset>
      <p className="t-xs muted">내용 확인을 위한 포장 개봉은 거절 사유가 아닙니다.</p>
      <div className="field">
        <label className="label" htmlFor="rj-basis">
          근거 (필수)
        </label>
        <textarea
          className="textarea"
          id="rj-basis"
          style={{ minHeight: 104 }}
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
          aria-invalid={errors.evidence ? true : undefined}
          aria-describedby={errors.evidence ? 'rj-basis-e rj-basis-h' : 'rj-basis-h'}
        />
        {errors.evidence ? (
          <span className="error-msg" id="rj-basis-e">
            {errors.evidence}
          </span>
        ) : null}
        <span className="hint" id="rj-basis-h">
          구매자의 이름·연락처는 적지 않습니다. 거절하면 PEAKET이 분쟁으로 접수해 확인합니다.
        </span>
      </div>
      <div className="dialog-actions">
        <button className="btn btn-ghost" type="button" disabled={isSending} onClick={onClose}>
          닫기
        </button>
        <button className="btn btn-danger" type="button" disabled={isSending} aria-busy={isSending} onClick={() => void send(reject)}>
          {isSending ? <span className="spinner" aria-hidden="true" /> : null}
          반품 거절하기
        </button>
      </div>
    </Modal>
  );
}
