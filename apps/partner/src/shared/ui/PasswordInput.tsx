'use client';
// 비밀번호 칸과 보기 토글(키트 .input-group + .icon-btn-sm). 로그인·초대 수락·비밀번호 바꾸기가 함께 쓴다. 붙여넣기와 비밀번호 관리자는 막지 않는다(d5 §6.1).
import { useState } from 'react';

export interface PasswordInputProps {
  id: string;
  autoComplete: 'current-password' | 'new-password';
  /** 보기 토글 이름(예: '비밀번호 보기', '지금 비밀번호 보기') */
  toggleLabel: string;
  /** 폼 값을 name으로 읽을 때(실제 로그인 폼) */
  name?: string;
  /** 값을 화면이 들고 있을 때(실제 로그인 폼). 없으면 defaultValue로 처음 값만 받는다 */
  value?: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
  defaultValue?: string;
  describedBy?: string;
  invalid?: boolean;
  autoFocus?: boolean;
}

export function PasswordInput({
  id,
  autoComplete,
  toggleLabel,
  name,
  value,
  onChange,
  disabled,
  defaultValue,
  describedBy,
  invalid,
  autoFocus,
}: PasswordInputProps) {
  const [show, setShow] = useState(false);
  return (
    <div className={invalid ? 'input-group is-error' : 'input-group'}>
      <input
        id={id}
        name={name}
        type={show ? 'text' : 'password'}
        autoComplete={autoComplete}
        value={value}
        defaultValue={value === undefined ? defaultValue : undefined}
        onChange={value === undefined ? undefined : (e) => onChange?.(e.target.value)}
        disabled={disabled}
        aria-invalid={invalid ? 'true' : undefined}
        aria-describedby={describedBy}
        autoFocus={autoFocus}
      />
      <button
        className="icon-btn icon-btn-sm"
        type="button"
        aria-label={toggleLabel}
        aria-pressed={show}
        aria-controls={id}
        disabled={disabled}
        onClick={() => setShow((v) => !v)}
      >
        <i className={show ? 'ic ic-eye-off' : 'ic ic-eye'} aria-hidden="true" />
      </button>
    </div>
  );
}
