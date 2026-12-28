'use client';
// SCR-055 실제 굿즈 주문 취소(POL-016 §1.4, d5 §5.29, openapi createShopOrderCancellation). 판단과 글은 model/cancel-request.ts가 만든다.
// 가상계좌로 낸 주문은 서버가 계좌를 요구한다(422). 그때 다시 로그인하고 이 주소로 돌아와 계좌를 받는다.
// 계좌와 재인증 토큰은 요청에만 싣고 저장소·주소·로그에 남기지 않는다.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getIdentityProviders } from '@peaket/api-client/endpoints/identity';
import { createShopOrderCancellation } from '@peaket/api-client/endpoints/shop';
import type { ShopOrderCancellationInput } from '@peaket/api-client/model';
import { BankAccountForm } from '@peaket/ds/BankAccountForm';
import { Dialog } from '@peaket/ds/Dialog';
import { webModalButtonClass } from '@peaket/ds/WebShell';
import { REFUND_BANKS, refundAccountShape } from '@peaket/validation/refund-account';
import { orderQuery } from '@/entities/order/browser';
import { readFan } from '@/shared/api';
import { reauthFailureText } from '@/shared/lib/reauth-failure';
import { pickupReauthToken, submitReauthForm } from '@/shared/lib/reauth-return';
import { cancelErrorText, isOrderChanged, needsReauth, needsRefundAccount, type CancelForm } from '../model/cancel-request';
import { isReturnRefused } from '../model/return-request';

const won = (n: number): string => `₩${new Intl.NumberFormat('ko-KR').format(n)}`;
const BANKS = REFUND_BANKS.map((b) => ({ value: b.code, label: b.label }));
/** 재인증에서 돌아온 주소의 표시 */
const RETURNED = 'cancel=account';

/** 확인 → (가상계좌면) 다시 로그인 → 계좌 입력 */
type Step = { kind: 'confirm' } | { kind: 'login' } | { kind: 'account'; reauthToken: string };

export interface CancelRequestLiveProps {
  orderId: string;
  form: CancelForm;
}

export function CancelRequestLive({ orderId, form }: CancelRequestLiveProps) {
  const [opened, setOpened] = useState<{ step: Step; error: string } | null>(null);
  const isPickedUp = useRef(false);

  // 처음 한 번: 재인증에서 돌아왔으면 토큰을 한 번 받아 계좌 칸을 연다
  useEffect(() => {
    if (isPickedUp.current || window.location.search !== `?${RETURNED}`) return;
    isPickedUp.current = true;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    void pickupReauthToken().then((r) => {
      if (r.kind === 'token') setOpened({ step: { kind: 'account', reauthToken: r.token }, error: '' });
      else setOpened({ step: { kind: 'login' }, error: reauthFailureText(r.reason) });
    });
  }, []);

  return (
    <>
      <button className="btn btn-outline btn-block md:inline-flex md:w-auto md:self-start" type="button" aria-haspopup="dialog" onClick={() => setOpened({ step: { kind: 'confirm' }, error: '' })}>
        주문 취소
      </button>
      {opened ? <CancelDialog orderId={orderId} form={form} first={opened.step} firstError={opened.error} onClose={() => setOpened(null)} /> : null}
    </>
  );
}

interface CancelDialogProps extends CancelRequestLiveProps {
  first: Step;
  firstError: string;
  onClose(): void;
}

function CancelDialog({ orderId, form, first, firstError, onClose }: CancelDialogProps) {
  const client = useQueryClient();
  const [step, setStep] = useState(first);
  const [error, setError] = useState(firstError);
  const [busy, setBusy] = useState(false);
  const key = useRef<string | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const isStale = useRef(false);

  // 창을 닫을 때 다시 읽는다. 먼저 읽으면 취소할 것이 없어진 주문에서 까닭을 보이기 전에 창이 사라진다
  function close() {
    if (isStale.current) void client.invalidateQueries({ queryKey: orderQuery(orderId).queryKey });
    onClose();
  }

  async function cancel(account?: { refundAccount: ShopOrderCancellationInput['refundAccount']; reauthToken: string }) {
    setBusy(true);
    setError('');
    key.current ??= crypto.randomUUID();
    const headers = { 'Idempotency-Key': key.current, ...(account ? { 'X-Reauth-Token': account.reauthToken } : {}) };
    try {
      await readFan(() => createShopOrderCancellation(orderId, { itemIds: form.itemIds, ...(account ? { refundAccount: account.refundAccount } : {}) }, { headers }));
      await client.invalidateQueries({ queryKey: orderQuery(orderId).queryKey });
      onClose();
    } catch (e) {
      if (isReturnRefused(e)) key.current = null;
      if (needsRefundAccount(e) || needsReauth(e)) setStep({ kind: 'login' });
      // 처음 묻는 계좌는 오류가 아니다
      setError(needsRefundAccount(e) && !account ? '' : cancelErrorText(e));
      setBusy(false);
      isStale.current ||= isOrderChanged(e);
    }
  }

  async function login() {
    setBusy(true);
    setError('');
    try {
      const { providers } = await readFan(() => getIdentityProviders());
      const provider = providers?.[0]?.provider;
      if (!provider) throw new Error('no-provider');
      submitReauthForm(provider, `/my/orders/${encodeURIComponent(orderId)}?${RETURNED}`, 'shop-cancel-refund-account');
    } catch {
      setError('지금은 다시 로그인을 시작할 수 없습니다. 잠시 뒤 다시 시도해 주세요');
      setBusy(false);
    }
  }

  function sendAccount(e: FormEvent<HTMLFormElement>, reauthToken: string) {
    e.preventDefault();
    const valueOf = (id: string) => e.currentTarget.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)?.value ?? '';
    const shape = refundAccountShape({ bankCode: valueOf('oc-bank'), accountNumber: valueOf('oc-acct'), holderName: valueOf('oc-name') });
    if (!shape.ok) return setError('은행과 계좌번호, 예금주를 다시 확인해 주세요');
    void cancel({ refundAccount: shape.value, reauthToken });
  }

  const primary = {
    confirm: { className: webModalButtonClass('danger'), text: `주문을 취소하고 ${won(form.refund)}을 환급받습니다`, busyText: '주문을 취소하고 있습니다', run: () => cancel() },
    login: { className: webModalButtonClass('primary'), text: '다시 로그인하고 계좌 입력하기', busyText: '로그인 화면으로 이동합니다', run: login },
    account: null,
  }[step.kind];

  return (
    <Dialog
      open
      onClose={close}
      dismissible={!busy}
      title={step.kind === 'confirm' ? '주문 취소' : '환불받을 계좌'}
      layout="auto"
      maxWidth={480}
      {...(step.kind === 'confirm' ? { role: 'alertdialog' as const, icon: 'alert' as const, iconTone: 'warning' as const, initialFocus: keepRef } : {})}
      actions={
        <div className="col gap-2 md:flex-row-reverse md:flex-wrap md:items-center">
          {primary ? (
            <button className={primary.className} type="button" disabled={busy} aria-busy={busy || undefined} onClick={() => void primary.run()}>
              {busy ? primary.busyText : primary.text}
            </button>
          ) : null}
          <button ref={keepRef} className={webModalButtonClass('ghost')} type="button" disabled={busy} onClick={close}>
            취소하지 않고 닫기
          </button>
        </div>
      }
    >
      {step.kind === 'confirm' ? (
        <>
          <p className="t-md">
            {form.reason} 바로 취소하고 {won(form.refund)}을 결제한 수단으로 환급합니다
          </p>
          <ul className="col t-sm muted" style={{ gap: 4 }}>
            {form.lines.map((line, i) => (
              <li key={form.itemIds[i]}>{line}</li>
            ))}
          </ul>
          {form.keepsShippingFee ? <p className="t-sm">이미 보낸 상품이 있어 처음 배송비는 환급하지 않습니다</p> : null}
        </>
      ) : null}
      {step.kind === 'login' ? <p className="t-md">가상계좌로 결제한 주문이라 환급받을 계좌가 필요합니다. 안전을 위해 다시 로그인한 뒤 계좌를 입력합니다. 주문은 아직 취소되지 않았습니다</p> : null}
      {step.kind === 'account' ? (
        <BankAccountForm
          idPrefix="oc"
          purpose="refund"
          label="환불받을 계좌"
          notice="계좌번호는 저장하지 않고 환급 요청에만 씁니다"
          banks={BANKS}
          submitHint={`주문을 바로 취소하고 ${won(form.refund)}을 이 계좌로 환급합니다`}
          submitLabel="주문 취소하고 환급받기"
          submitting={busy}
          submittingLabel="주문을 취소하고 있습니다"
          submittingStatus="주문을 취소하고 있습니다"
          onSubmit={(e) => sendAccount(e, step.reauthToken)}
        />
      ) : null}
      {error ? (
        <p className="error-msg" role="alert">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
