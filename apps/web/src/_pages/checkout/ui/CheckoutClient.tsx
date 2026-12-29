'use client';
// SCR-011 주문·결제의 움직이는 부분: 필수 동의 체크(③④) ↔ 결제 버튼(휴대폰·태블릿 아래 띠, 데스크톱 오른쪽 패널).
// 결제 버튼은 예매자 필수 입력이나 필수 동의가 빠지면 aria-disabled + 보이는 이유 글(버튼 아래, aria-describedby)이다. 홀드 만료 대화상자는 HoldExpiredDialog.tsx에 있다.
// 미리보기(개발 서버)의 [결제하기]는 결제 복귀 화면으로 가고, 실제 화면은 onPay로 주문을 만든다(ADR-0228).
import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useStickyInset } from '@/shared/lib/sticky-inset';
import { payBlockReason } from '../model/pay-block';
import type { PayMode } from '../model/view';

type ConsentKey = 'thirdParty' | 'terms';
interface ConsentValue {
  checked: Record<ConsentKey, boolean>;
  set: (key: ConsentKey, value: boolean) => void;
  /** 체크를 모두 지운다(동의 문안이 바뀌었다는 응답 뒤) */
  clear: () => void;
}

const ConsentContext = createContext<ConsentValue | null>(null);

export function useCheckoutConsent(): ConsentValue {
  const ctx = useContext(ConsentContext);
  if (!ctx) throw new Error('CheckoutConsentProvider 안에서만 쓴다');
  return ctx;
}

/** 필수 동의 두 개의 체크 상태를 본문(체크 칸)과 결제 버튼(아래 띠·오른쪽 패널)이 함께 본다. storageKey를 주면 새로고침에 되살린다(개인정보 없음, docs/frontend.md §3.12) */
export function CheckoutConsentProvider({ initialAgreed, storageKey, children }: { initialAgreed: boolean; storageKey?: string; children: ReactNode }) {
  const [checked, setChecked] = useState<Record<ConsentKey, boolean>>(() => {
    const none = { thirdParty: initialAgreed, terms: initialAgreed };
    if (!storageKey) return none;
    try {
      const v = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as Partial<Record<ConsentKey, unknown>> | null;
      return v ? { thirdParty: v.thirdParty === true, terms: v.terms === true } : none;
    } catch {
      return none;
    }
  });
  useEffect(() => {
    if (!storageKey) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(checked));
    } catch {
      /* 저장소를 못 쓰면 새로고침에 되살리지 못할 뿐이다 */
    }
  }, [checked, storageKey]);
  return (
    <ConsentContext.Provider value={{ checked, set: (key, value) => setChecked((prev) => ({ ...prev, [key]: value })), clear: () => setChecked({ thirdParty: false, terms: false }) }}>
      {children}
    </ConsentContext.Provider>
  );
}

/** 필수 동의 체크 줄(.check-row + .cb) */
export function ConsentCheck({ id, which, children }: { id: string; which: ConsentKey; children: ReactNode }) {
  const { checked, set } = useCheckoutConsent();
  return (
    <label className="check-row" htmlFor={id}>
      <input className="cb" id={id} type="checkbox" checked={checked[which]} onChange={(e) => set(which, e.target.checked)} />
      {children}
    </label>
  );
}

const PAY_NOTE = '결제 접수 후 확정까지 몇 초가 걸립니다. 좌석이 먼저 확정되지 않으면 결제되지 않습니다';

export interface PayActionProps {
  /** bar: 휴대폰·태블릿 아래 고정 띠(lg에서 숨김) · panel: 데스크톱 오른쪽 주문 요약 안 */
  layout: 'bar' | 'panel';
  mode: PayMode;
  /** '₩308,000' */
  amountText: string;
  /** 홀드 남은 시간 '5:12'와 낭독 이름 */
  holdText: string;
  holdAria: string;
  /** 세션 남은 시간 '25:00'과 낭독 이름 */
  sessionText?: string;
  sessionAria?: string;
  /** 미리보기: 결제창 복귀 화면(결제창을 흉내 낸다) */
  returnHref?: string;
  /** 실제 화면: 주문을 만든다 */
  onPay?: () => void;
  /** 예매자 필수 입력 오류 첫 줄(없으면 null). 있으면 mode가 consent일 때 결제 버튼을 막는다 */
  formReason?: string | null;
  /** 결제수단을 고르지 않았을 때의 이유(없으면 null). 있으면 mode가 consent일 때 결제 버튼을 막는다 */
  methodReason?: string | null;
  busy?: boolean;
  /** 본인확인 정보가 없을 때 결제 버튼 자리에 둔다 */
  verify?: ReactNode;
}

export function PayAction({ layout, mode, amountText, holdText, holdAria, sessionText, sessionAria, returnHref, onPay, formReason = null, methodReason = null, busy = false, verify }: PayActionProps) {
  const router = useRouter();
  const { checked } = useCheckoutConsent();
  // 띠의 실제 높이를 아래 스크롤 여백으로(docs/frontend.md §5.11 '초점이 가려지지 않게', BAT-171 R171-2)
  const barRef = useStickyInset('bottom');
  const reason = payBlockReason(mode, { consentOk: checked.thirdParty && checked.terms, formReason, methodReason });
  const reasonId = `pay-why-${layout}`;
  const timerTone = mode === 'pay-paused' ? 'is-paused' : mode === 'expired' ? 'is-expired' : '';
  const timer = (
    <span
      className={`timer ${timerTone}`.trim()}
      {...(layout === 'panel'
        ? { role: 'timer', 'aria-label': mode === 'expired' ? '홀드 시간 끝남' : mode === 'pay-paused' ? `${holdAria}, 멈춤` : holdAria }
        : { 'aria-hidden': true })}
    >
      <i className={`ic ${mode === 'pay-paused' ? 'ic-pause' : 'ic-clock'}`} aria-hidden="true" />
      {mode === 'expired' ? '만료' : holdText}
    </span>
  );
  const sessionTimer =
    sessionText !== undefined ? (
      <span
        className="timer"
        {...(layout === 'panel' ? { role: 'timer', 'aria-label': sessionAria ?? sessionText } : { 'aria-hidden': true })}
      >
        <i className="ic ic-clock" aria-hidden="true" />
        {layout === 'bar' ? `세션 ${sessionText}` : sessionText}
      </span>
    ) : null;
  const reasonEl = reason ? (
    <p className={`t-sm fw-b${reason.tone === 'danger' ? ' tx-danger' : ''}`} id={reasonId} role={reason.role}>
      {reason.text}
    </p>
  ) : null;
  const button =
    mode === 'no-id' && verify ? (
      verify
    ) : mode === 'no-id' ? (
      // 본인확인 정보를 잃은 경우: 이 화면 위에 기관 창(SCR-006)을 연다. 창은 데이터 연결 단계에서 붙인다
      <button className={`btn btn-primary btn-lg ${layout === 'panel' ? 'btn-block' : 'grow min-w-fit md:flex-none'}`} type="button">
        <i className="ic ic-phone" aria-hidden="true" />
        휴대폰 본인확인
      </button>
    ) : (
      <button
        className={`btn btn-primary btn-lg ${layout === 'panel' ? 'btn-block' : 'grow min-w-fit md:flex-none'}`}
        type="button"
        aria-disabled={reason || busy ? true : undefined}
        aria-busy={busy || undefined}
        aria-describedby={reason ? reasonId : undefined}
        data-disabled={reason ? '' : undefined}
        onClick={() => {
          if (reason || busy) return;
          if (onPay) onPay();
          else if (returnHref) router.push(returnHref);
        }}
      >
        {busy ? '주문을 만드는 중' : `${amountText} 결제하기`}
      </button>
    );

  if (layout === 'panel') {
    return (
      <div className="col" style={{ gap: 12 }}>
        <div className="row between">
          <span className="t-sm fw-b">홀드 남은 시간</span>
          {timer}
        </div>
        {sessionTimer ? (
          <div className="row between">
            <span className="t-sm fw-b">세션 남은 시간</span>
            {sessionTimer}
          </div>
        ) : null}
        <p className="t-xs muted">{PAY_NOTE}</p>
        {button}
        {reasonEl}
      </div>
    );
  }
  return (
    <div ref={barRef} className="bottom-bar sticky bottom-0 z-10 short-screen:static md:px-6 md:pt-3.5 md:pb-[22px] lg:hidden">
      <div className="flex w-full flex-col gap-2 md:mx-auto md:max-w-[600px] md:flex-row md:flex-wrap md:items-center md:gap-4">
        <div className="col gap-2 md:min-w-0 md:flex-1 md:gap-1">
          <p className="t-xs muted">{PAY_NOTE}</p>
        </div>
        {/* 휴대폰에서 타이머 둘과 버튼이 한 줄에 못 들어가면 버튼이 다음 줄을 다 쓴다 */}
        <div className="row gap-2 max-md:flex-wrap md:gap-4">
          {sessionTimer}
          {timer}
          {button}
        </div>
        {reasonEl ? <div className="w-full md:flex md:basis-full md:justify-end">{reasonEl}</div> : null}
      </div>
    </div>
  );
}
