'use client';

// 주문 연락처 칸(SCR-011 예매자 휴대폰·SCR-015 받는 분 연락처, ADR-0503).
// 주문 서버가 계정에 등록한 휴대폰 번호로 채우므로 입력 칸이 아니다: 가린 번호를 바꿀 수 없게 보이고 초점도 받지 않는다.
// 등록 번호가 없으면 그 자리에 [휴대폰 인증](목적 CONTACT)과 수집 동의 고지를 두고, 인증을 마치면 프로필을 다시 읽는다.
import { CONTACT_FIXED_HINT, type ContactPhoneState } from '@/entities/me';
import { VERIFY_PURPOSE_TEXT } from '../model';
import { VerifyFlowProvider, VerifyTrigger, VerifyWaitingStatus } from './VerifyFlow';

export interface ContactPhoneFieldProps {
  /** 칸 id 앞머리(라벨·설명 id에 쓴다) */
  id: string;
  label: string;
  state: ContactPhoneState;
  onReload: () => void;
  /** 오류 요약에서 가리킬 글(주문이 contact-required로 거절됐을 때 등) */
  error?: string | undefined;
  /** 결제 진행 중 등으로 인증을 막는다 */
  disabled?: boolean;
  /** 본인확인 창을 닫고 돌아올 주소(없으면 지금 화면) */
  next?: string;
}

/** 가린 번호(초점 없음) 또는 [휴대폰 인증]. 인증 버튼은 키보드로 닿는다 */
export function ContactPhoneField({ id, label, state, onReload, error, disabled, next }: ContactPhoneFieldProps) {
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-e`;
  return (
    <div className="field" id={id} data-verify-scope="">
      <span className="label" id={labelId}>
        {label} <span className="opt">(필수)</span>
      </span>
      {state.kind === 'ready' ? (
        <>
          {/* 입력 칸이 아니다: 값은 계정 등록 번호로 고정이고 탭 차례에 들지 않는다(ADR-0503) */}
          <output className="input num" aria-labelledby={labelId} aria-describedby={hintId} style={{ display: 'flex', alignItems: 'center', background: 'var(--surface-2, var(--bg-subtle))', cursor: 'default' }}>
            {state.masked}
          </output>
          <span className="hint" id={hintId}>
            {CONTACT_FIXED_HINT}
          </span>
        </>
      ) : state.kind === 'missing' ? (
        <VerifyFlowProvider purpose="contact" {...(next ? { next } : {})} onSettled={(o) => (o === 'success' ? onReload() : undefined)}>
          <div className="col" style={{ gap: 6 }}>
            <VerifyTrigger className="btn btn-outline self-start" describedBy={`${hintId}${error ? ` ${errorId}` : ''}`} disabled={disabled}>
              <i className="ic ic-phone" aria-hidden="true" />
              휴대폰 인증
            </VerifyTrigger>
            <VerifyWaitingStatus
              fallback={
                <span className="hint" id={hintId}>
                  등록한 연락처가 없습니다. {VERIFY_PURPOSE_TEXT.contact}
                </span>
              }
            />
          </div>
        </VerifyFlowProvider>
      ) : state.kind === 'error' ? (
        <div className="row" style={{ gap: 8 }}>
          <span className="hint" id={hintId}>
            연락처를 불러오지 못했습니다
          </span>
          <button className="btn btn-ghost btn-sm" type="button" onClick={onReload}>
            다시 시도
          </button>
        </div>
      ) : (
        <span className="hint" id={hintId} role="status">
          연락처를 확인하고 있습니다
        </span>
      )}
      {error ? (
        <span className="error-msg" id={errorId}>
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {error}
        </span>
      ) : null}
    </div>
  );
}
