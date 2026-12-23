'use client';
// 현장 수령 확인(POL-016, openapi createPartnerMerchPickup). 교환권 값을 넣거나 QR 리더기(글자를 친 뒤 Enter)로 찍는다.
// 교환권 값은 이 창의 상태에만 있다. 주소·저장소·콘솔·모듈 변수에 두지 않고, 결과를 들으면 지우고 창을 닫으면 함께 사라진다(ASVS 14.2.1·14.3.3).
import { useEffect, useRef, useState } from 'react';
import { confirmPickup, type PickupResult } from '@/shared/api/partner-live';
import { isAnswerLost } from '@/shared/api/problem';
import { kstStamp } from '@/shared/lib/kst';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { pickupFailureText } from '../../../model/shipping-live';

export function PickupDesk({ onPickedUp }: { onPickedUp: () => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <p className="t-sm muted">구매자가 내민 교환권으로 확인합니다. 구매자의 이름과 연락처는 보이지 않습니다.</p>
      <button ref={openerRef} className="btn btn-outline" type="button" aria-expanded={isOpen} aria-controls="pickup-panel" onClick={() => setIsOpen(true)} style={{ alignSelf: 'flex-start' }}>
        <i className="ic ic-qr" aria-hidden="true" />
        현장 수령 확인
      </button>
      <div id="pickup-panel">
        {isOpen ? (
          <PickupPanel
            onPickedUp={onPickedUp}
            onClose={() => {
              setIsOpen(false);
              openerRef.current?.focus();
            }}
          />
        ) : null}
      </div>
    </>
  );
}

type Outcome = { kind: 'done'; result: PickupResult } | { kind: 'failed'; text: string };

function PickupPanel({ onPickedUp, onClose }: { onPickedUp: () => void; onClose: () => void }) {
  const [voucher, setVoucher] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const keys = useAttemptKeys();
  const { isSending, send } = useSending();
  const boxRef = useRef<HTMLInputElement>(null);

  useEffect(() => boxRef.current?.focus(), []);

  async function confirm() {
    const token = voucher.trim();
    if (token === '') {
      setOutcome({ kind: 'failed', text: '교환권 값을 넣거나 QR을 찍어 주세요.' });
      return;
    }
    setOutcome(null);
    try {
      const result = await keys.send('pickup', token, (key) => confirmPickup(token, key));
      setOutcome({ kind: 'done', result });
      setVoucher('');
      onPickedUp();
    } catch (e) {
      setOutcome({ kind: 'failed', text: pickupFailureText(e) });
      // 답을 잃었으면 같은 교환권을 다시 보내야 한다. 값을 고른 채 두어, 리더기로 찍으면 이어 붙지 않고 바뀐다
      if (isAnswerLost(e)) boxRef.current?.select();
      else setVoucher('');
    }
    boxRef.current?.focus();
  }

  return (
    <form
      className="col"
      style={{ gap: 14 }}
      aria-label="현장 수령"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send(confirm);
      }}
    >
      <p className="t-sm fw-b">한 번 확인하면 되돌릴 수 없습니다. 교환권 하나로 그 주문의 현장 수령 상품을 모두 수령 처리합니다.</p>
      <div className="field">
        <label className="label" htmlFor="pk-voucher">
          교환권 값
        </label>
        {/* 처리하는 동안은 읽기 전용이다. 그사이 찍은 다른 교환권이 결과를 지우며 말없이 사라지지 않게 처음부터 쳐지지 않는다 */}
        <input
          className="input"
          id="pk-voucher"
          ref={boxRef}
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={voucher}
          readOnly={isSending}
          onChange={(e) => setVoucher(e.target.value)}
          aria-describedby="pk-voucher-h"
        />
        <span className="hint" id="pk-voucher-h">
          이 칸에 커서를 둔 채 QR 리더기로 찍거나 값을 붙여 넣습니다. 한글이 찍히면 키보드를 영문으로 바꾼 뒤 다시 찍어 주세요.
        </span>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-primary" type="submit" aria-busy={isSending} aria-disabled={isSending}>
          {isSending ? <span className="spinner" aria-hidden="true" /> : null}
          수령 확인하기
        </button>
        <button className="btn btn-ghost" type="button" disabled={isSending} onClick={onClose}>
          닫기
        </button>
      </div>
      {isSending ? (
        <p className="t-sm" role="status">
          교환권을 확인하는 중입니다. 끝난 뒤에 다음 교환권을 찍어 주세요.
        </p>
      ) : null}
      {outcome?.kind === 'done' ? <PickedUp result={outcome.result} /> : null}
      {outcome?.kind === 'failed' ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">{outcome.text}</div>
        </div>
      ) : null}
    </form>
  );
}

function PickedUp({ result }: { result: PickupResult }) {
  return (
    <div className="banner banner-success" role="status">
      <i className="ic ic-check-circle" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">수령 처리했습니다. 아래 상품을 내주세요</span>
        <ul>
          {result.items.map((item) => (
            <li key={item.itemId}>
              {item.productName}
              {item.optionSummary ? ` · ${item.optionSummary}` : ''} · {item.quantity}개
            </li>
          ))}
        </ul>
        <span className="t-xs muted">처리 시각 {kstStamp(result.pickedUpAt)}</span>
      </div>
    </div>
  );
}
