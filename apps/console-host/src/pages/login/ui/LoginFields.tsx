// 로그인 단계마다의 입력 칸. 적은 값은 단계 전환이 지우므로 model/use-login-flow.ts가 갖는다.
import { useState } from 'react';
import { OTPInput } from '@peaket/ds/OTPField';
import type { LoginEntry } from '../model/use-login-flow';

type OnChange = (name: keyof LoginEntry, value: string) => void;

export interface PasswordFieldsProps {
  email: string;
  password: string;
  onChange: OnChange;
}

export function PasswordFields({ email, password, onChange }: PasswordFieldsProps) {
  return (
    <>
      <div className="field">
        <label className="label" htmlFor="lg-email">업무용 이메일</label>
        <input
          className="input"
          id="lg-email"
          type="email"
          inputMode="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => onChange('email', e.target.value)}
        />
      </div>
      <div className="field">
        <label className="label" htmlFor="lg-pw">비밀번호</label>
        <input
          className="input"
          id="lg-pw"
          type="password"
          autoComplete="current-password"
          required
          aria-describedby="lg-pw-h"
          value={password}
          onChange={(e) => onChange('password', e.target.value)}
        />
        <span className="hint" id="lg-pw-h">15자 이상입니다. 비밀번호 관리자의 자동 입력과 붙여넣기를 쓸 수 있습니다.</span>
      </div>
    </>
  );
}

export interface CodeFieldProps {
  code: string;
  /** 만료 카드(1단계)에서는 넣지 않아도 된다 */
  required: boolean;
  onChange: OnChange;
}

/** 2단계 코드 칸. 복구 코드에는 글자가 섞여 있어, 휴대폰에서 숫자판만 뜨지 않게 칸을 바꾼다 */
export function CodeField({ code, required, onChange }: CodeFieldProps) {
  const [isRecovery, setRecovery] = useState(false);
  return (
    <div className="field">
      <label className="label" htmlFor="tp-otp">{isRecovery ? '복구 코드' : '인증 앱의 6자리 코드'}</label>
      {isRecovery ? (
        <input
          className="input"
          id="tp-otp"
          type="text"
          inputMode="text"
          autoComplete="off"
          maxLength={32}
          required={required}
          aria-describedby="tp-h"
          value={code}
          onChange={(e) => onChange('code', e.target.value)}
        />
      ) : (
        <OTPInput id="tp-otp" required={required} aria-describedby="tp-h" value={code} onChange={(e) => onChange('code', e.target.value)} />
      )}
      <span className="hint" id="tp-h">
        {isRecovery ? '계정을 만들 때 받은 복구 코드 하나를 적습니다. 코드마다 한 번만 쓸 수 있습니다.' : '휴대폰을 쓸 수 없으면 계정을 만들 때 받은 복구 코드로 로그인합니다.'}
      </span>
      <button
        className="btn btn-text"
        type="button"
        style={{ alignSelf: 'flex-start' }}
        onClick={() => {
          setRecovery((v) => !v);
          onChange('code', '');
        }}
      >
        {isRecovery ? '인증 앱 코드로 로그인' : '복구 코드로 로그인'}
      </button>
    </div>
  );
}
