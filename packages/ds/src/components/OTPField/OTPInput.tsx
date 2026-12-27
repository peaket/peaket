'use client';
// CMP-007의 입력 칸(ADR-0609 결정 5). 진짜 입력 칸은 하나이고 글자만 투명하게 해 위에 덮는다. 보이는 여섯 칸은 그 값과 커서를 비춘 장식이다.
// 칸을 여섯 개의 입력으로 나누지 않으므로 붙여넣기·자동 채우기·화면 낭독기가 보통 입력 칸처럼 된다(WCAG 3.3.8).
// - 숫자 아닌 글자는 넣는 즉시 빼고 앞 여섯 숫자만 남긴다. maxlength를 두면 붙여넣은 '123 456'을 브라우저가 먼저 잘라 다섯 자리가 된다.
// - 누르면 커서를 끝으로 보낸다. 투명한 글자의 자리는 보이는 칸과 달라, 누른 칸에 커서가 가지 않기 때문이다.
import { forwardRef, useState, type ChangeEvent, type InputHTMLAttributes, type SyntheticEvent } from 'react';
import { cx } from '../../lib/cx';

const LENGTH = 6;
const SLOTS = Array.from({ length: LENGTH }, (_, i) => i);
const onlyDigits = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(0, LENGTH);

export type OTPInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'type' | 'maxLength'> & {
  /** 이야기와 목업에서 초점이 있는 모습을 보인다 */
  showFocus?: boolean;
};

export const OTPInput = forwardRef<HTMLInputElement, OTPInputProps>(function OTPInput({ className, showFocus = false, value, defaultValue, onChange, onFocus, onBlur, onSelect, onClick, ...rest }, ref) {
  const [typed, setTyped] = useState(() => onlyDigits(defaultValue));
  const [isFocused, setIsFocused] = useState(false);
  const [caret, setCaret] = useState(0);
  const digits = value === undefined ? typed : onlyDigits(value);
  const isActive = isFocused || showFocus;
  // 다 채우면 마지막 칸을 고른 것으로 보인다
  const active = Math.min(isFocused ? caret : digits.length, LENGTH - 1);
  const isInvalid = rest['aria-invalid'] === true || rest['aria-invalid'] === 'true';

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const next = onlyDigits(e.target.value);
    if (next !== e.target.value) e.target.value = next;
    setTyped(next);
    setCaret(e.target.selectionStart ?? next.length);
    onChange?.(e);
  };
  const followCaret = (e: SyntheticEvent<HTMLInputElement>) => setCaret(e.currentTarget.selectionStart ?? digits.length);

  return (
    <span className={cx('otp-slots', isActive && 'is-active', isInvalid && 'is-error', rest.disabled && 'is-disabled', className)}>
      <span className="otp-slots-row" aria-hidden="true">
        {SLOTS.map((i) => (
          <span key={i} className={cx('otp-slot', digits[i] !== undefined && 'is-filled', isActive && i === active && 'is-current')}>
            {digits[i] ?? (isActive && i === active ? <span className="otp-caret" /> : null)}
          </span>
        ))}
      </span>
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        spellCheck={false}
        {...rest}
        className="otp-slots-input"
        {...(value === undefined ? { defaultValue } : { value })}
        onChange={handleChange}
        onSelect={(e) => {
          followCaret(e);
          onSelect?.(e);
        }}
        onClick={(e) => {
          const { value: now, selectionStart, selectionEnd } = e.currentTarget;
          if (selectionStart === selectionEnd) e.currentTarget.setSelectionRange(now.length, now.length);
          followCaret(e);
          onClick?.(e);
        }}
        onFocus={(e) => {
          setIsFocused(true);
          followCaret(e);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setIsFocused(false);
          onBlur?.(e);
        }}
      />
    </span>
  );
});
