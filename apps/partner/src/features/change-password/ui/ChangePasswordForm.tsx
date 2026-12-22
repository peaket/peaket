'use client';
// 비밀번호 바꾸기 폼(d5 §6.1 '비밀번호를 바꿔야 하는 세션'·'비밀번호 거절'). 콘솔을 막는 카드와 내 계정의 대화상자가 함께 쓴다.
// - 지금 비밀번호와 새 비밀번호를 함께 받는다(ASVS v5.0.0-6.2.3). 새 비밀번호는 잘못 적으면 재초대를 받아야 해 두 번 적게 한다.
// - 실패해도 적은 값을 지우지 않는다. 지금 비밀번호가 틀린 때만 그 칸을 비운다.
// - 비밀번호는 이 부품의 상태에만 두고, 바꾸면 바로 지운다. 부품이 사라지면 함께 사라진다(ASVS v5.0.0-14.3.3).
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { PASSWORD_HINT, PASSWORD_REJECT_HINT } from '@/shared/lib/password-rules';
import { PasswordInput } from '@/shared/ui/PasswordInput';
import { changePassword, issueBeforeSending, type ChangeFailure, type PasswordChange } from '../model/change-password';

const EMPTY: PasswordChange = { current: '', next: '', again: '' };

export interface ChangePasswordFormProps {
  onChanged: () => void;
  describedBy?: string;
  /** 보내기 버튼 왼쪽의 버튼(카드의 [로그아웃], 대화상자의 [닫기]) */
  secondaryAction: ReactNode;
}

export function ChangePasswordForm({ onChanged, describedBy, secondaryAction }: ChangePasswordFormProps) {
  const [values, setValues] = useState<PasswordChange>(EMPTY);
  const [failure, setFailure] = useState<ChangeFailure | null>(null);
  const [busy, setBusy] = useState(false);
  // 같은 틱에 두 번 눌러도 요청이 둘 나가지 않게 state와 별개로 잠근다
  const sending = useRef(false);

  useEffect(() => {
    // 보내는 동안 칸을 끄므로 초점을 잃는다. 고쳐야 할 칸으로 옮긴다
    if (failure && failure.field !== 'form') document.getElementById(`cp-${failure.field}`)?.focus();
  }, [failure]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending.current) return;
    // 비밀번호 관리자의 자동 입력이 React 상태를 거치지 않아도 값이 빠지지 않게 폼에서 읽는다(로그인 화면과 같은 방식)
    const form = new FormData(e.currentTarget);
    const typed: PasswordChange = { current: String(form.get('current-password') ?? ''), next: String(form.get('new-password') ?? ''), again: String(form.get('new-password-again') ?? '') };
    setValues(typed);
    const issue = issueBeforeSending(typed);
    setFailure(issue);
    if (issue) return;

    sending.current = true;
    setBusy(true);
    const result = await changePassword(typed);
    sending.current = false;
    setBusy(false);
    if (result.kind === 'changed') {
      setValues(EMPTY);
      onChanged();
      return;
    }
    if (result.failure.field === 'current') setValues((now) => ({ ...now, current: '' }));
    setFailure(result.failure);
  }

  const errorOf = (field: ChangeFailure['field']) => (failure?.field === field ? failure.text : null);
  const change = (field: keyof PasswordChange) => (value: string) => setValues((now) => ({ ...now, [field]: value }));
  const formError = errorOf('form');

  return (
    <form className="col" style={{ gap: 16 }} aria-label="비밀번호 바꾸기" aria-describedby={describedBy} aria-busy={busy || undefined} onSubmit={(e) => void onSubmit(e)}>
      <PasswordField
        id="cp-current"
        name="current-password"
        label="지금 비밀번호"
        autoComplete="current-password"
        value={values.current}
        onChange={change('current')}
        disabled={busy}
        error={errorOf('current')}
        hint="붙여넣기와 비밀번호 관리자 자동 입력을 쓸 수 있습니다"
        autoFocus
      />
      <PasswordField
        id="cp-next"
        name="new-password"
        label="새 비밀번호"
        autoComplete="new-password"
        value={values.next}
        onChange={change('next')}
        disabled={busy}
        error={errorOf('next')}
        hint={failure?.isRejected ? PASSWORD_REJECT_HINT : PASSWORD_HINT}
      />
      <PasswordField id="cp-again" name="new-password-again" label="새 비밀번호 다시 입력" autoComplete="new-password" value={values.again} onChange={change('again')} disabled={busy} error={errorOf('again')} />
      {formError ? <FieldError id="cp-form-e">{formError}</FieldError> : null}
      <div className="row" style={{ gap: 8 }}>
        {secondaryAction}
        <button className="btn btn-primary btn-lg grow" type="submit" disabled={busy}>
          {busy ? <span className="spinner" aria-hidden="true" /> : null}
          비밀번호 바꾸기
        </button>
      </div>
      {busy ? (
        <span className="sr-only" role="status">
          비밀번호를 바꾸고 있습니다
        </span>
      ) : null}
    </form>
  );
}

interface PasswordFieldProps {
  id: string;
  name: string;
  label: string;
  autoComplete: 'current-password' | 'new-password';
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  error: string | null;
  hint?: string;
  autoFocus?: boolean;
}

function PasswordField({ id, label, error, hint, ...input }: PasswordFieldProps) {
  const describedBy = [error ? `${id}-e` : '', hint ? `${id}-h` : ''].filter(Boolean).join(' ');
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <PasswordInput id={id} toggleLabel={`${label} 보기`} invalid={error !== null} describedBy={describedBy || undefined} {...input} />
      {error ? <FieldError id={`${id}-e`}>{error}</FieldError> : null}
      {hint ? (
        <span className="hint" id={`${id}-h`}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <span className="error-msg" id={id} role="alert">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      {children}
    </span>
  );
}
