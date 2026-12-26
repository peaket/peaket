// 비밀번호 바꾸기 폼(SCR-028). 내 계정의 대화상자와 '비밀번호를 바꿔 주세요' 카드가 함께 쓴다. 적은 값은 이 부품에만 있다.
import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@peaket/ds/Button';
import { changePassword, passwordEntryIssue, passwordFailureOf, type PasswordEntry, type PasswordFailure } from '../model/account-security';
import { FieldError } from './AuthCard';

const FIELDS: readonly { name: keyof PasswordEntry; label: string; autoComplete: string; hint?: string }[] = [
  { name: 'current', label: '지금 비밀번호', autoComplete: 'current-password' },
  { name: 'next', label: '새 비밀번호', autoComplete: 'new-password', hint: '15자 이상입니다. 비밀번호 관리자의 자동 입력과 붙여넣기를 쓸 수 있습니다.' },
  { name: 'again', label: '새 비밀번호 다시 입력', autoComplete: 'new-password' },
];

export interface PasswordFormProps {
  /** 칸 id의 앞머리. 대화상자를 연 채 카드가 뜨면 둘이 한 문서에 함께 있다 */
  idPrefix: string;
  describedBy: string;
  submitText: string;
  onChanged: () => void;
  /** 바꾸기 왼쪽의 버튼. 보내는 동안에는 막아야 바뀌었는지 모른 채 떠나지 않는다 */
  secondaryAction: (busy: boolean) => ReactNode;
  onBusyChange?: (busy: boolean) => void;
}

export function PasswordForm({ idPrefix, describedBy, submitText, onChanged, secondaryAction, onBusyChange }: PasswordFormProps) {
  const [entry, setEntry] = useState<PasswordEntry>({ current: '', next: '', again: '' });
  const [shown, setShown] = useState<ReadonlySet<keyof PasswordEntry>>(new Set());
  const [failure, setFailure] = useState<PasswordFailure | null>(null);
  const [busy, setBusy] = useState(false);

  function setSending(next: boolean) {
    setBusy(next);
    onBusyChange?.(next);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const issue = passwordEntryIssue(entry);
    setFailure(issue);
    if (issue) return;
    setSending(true);
    try {
      await changePassword(entry);
    } catch (error) {
      setFailure(passwordFailureOf(error));
      setSending(false);
      return;
    }
    onChanged();
  }

  function toggle(name: keyof PasswordEntry) {
    const next = new Set(shown);
    if (!next.delete(name)) next.add(name);
    setShown(next);
  }

  return (
    <form className="col" style={{ gap: 16 }} aria-describedby={describedBy} aria-busy={busy || undefined} onSubmit={(e) => void submit(e)}>
      {FIELDS.map(({ name, label, autoComplete, hint }) => {
        const id = `${idPrefix}-${name}`;
        const isWrong = failure?.field === name;
        const isShown = shown.has(name);
        return (
          <div className="field" key={name}>
            <label className="label" htmlFor={id}>
              {label}
            </label>
            <div className={`input-group${isWrong ? ' is-error' : ''}`}>
              <input
                id={id}
                type={isShown ? 'text' : 'password'}
                autoComplete={autoComplete}
                autoCapitalize="none"
                spellCheck={false}
                value={entry[name]}
                readOnly={busy}
                aria-invalid={isWrong ? 'true' : undefined}
                aria-describedby={[isWrong ? `${id}-e` : '', hint ? `${id}-h` : ''].filter(Boolean).join(' ') || undefined}
                onChange={(e) => setEntry({ ...entry, [name]: e.target.value })}
              />
              <button className="icon-btn icon-btn-sm" type="button" aria-label={`${label} 보기`} aria-pressed={isShown} onClick={() => toggle(name)}>
                <i className={`ic ${isShown ? 'ic-eye-off' : 'ic-eye'}`} aria-hidden="true" />
              </button>
            </div>
            {hint ? (
              <span className="hint" id={`${id}-h`}>
                {hint}
              </span>
            ) : null}
            <FieldError id={`${id}-e`} text={isWrong ? failure.text : null} />
          </div>
        );
      })}
      <FieldError id={`${idPrefix}-e`} text={failure?.field === 'form' ? failure.text : null} />
      <div className="dialog-actions">
        {secondaryAction(busy)}
        <Button type="submit" loading={busy}>
          {submitText}
        </Button>
      </div>
    </form>
  );
}
