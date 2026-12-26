// 내 계정(/me)의 비밀번호 바꾸기, 인증 앱 다시 등록, 새 복구 코드 대화상자(SCR-028, ADR-0602). 비밀 값은 부른 쪽이 주고, 닫으면 함께 사라진다.
import { useState, type FormEvent } from 'react';
import { Button } from '@peaket/ds/Button';
import { copyText } from '@/shared/lib/clipboard';
import { Overlay } from '@/shared/ui/Overlay';
import { changePassword, confirmFailureOf, confirmTotp, passwordEntryIssue, passwordFailureOf, type PasswordEntry, type PasswordFailure } from '../model/account-security';
import { setupKeyOf } from '../model/invite';
import { FieldError } from './AuthCard';

const FIELDS: readonly { name: keyof PasswordEntry; label: string; autoComplete: string; hint?: string }[] = [
  { name: 'current', label: '지금 비밀번호', autoComplete: 'current-password' },
  { name: 'next', label: '새 비밀번호', autoComplete: 'new-password', hint: '15자 이상입니다. 비밀번호 관리자의 자동 입력과 붙여넣기를 쓸 수 있습니다.' },
  { name: 'again', label: '새 비밀번호 다시 입력', autoComplete: 'new-password' },
];

export function PasswordDialog({ onChanged, onClose }: { onChanged: () => void; onClose: () => void }) {
  const [entry, setEntry] = useState<PasswordEntry>({ current: '', next: '', again: '' });
  const [failure, setFailure] = useState<PasswordFailure | null>(null);
  const [busy, setBusy] = useState(false);
  // 보낸 뒤에 닫으면 바뀌었는지 알 수 없다
  const close = () => (busy ? undefined : onClose());

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const issue = passwordEntryIssue(entry);
    setFailure(issue);
    if (issue) return;
    setBusy(true);
    try {
      await changePassword(entry);
      onChanged();
    } catch (error) {
      setFailure(passwordFailureOf(error));
      setBusy(false);
    }
  }

  return (
    <Overlay onClose={close}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="me-pw-h" aria-describedby="me-pw-d" aria-busy={busy || undefined} style={{ maxWidth: 460 }} onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id="me-pw-h">
          비밀번호 바꾸기
        </h2>
        <p className="t-sm" id="me-pw-d">
          바꾸면 지금 로그인만 남고 이 계정의 다른 로그인은 모두 끝납니다.
        </p>
        {FIELDS.map(({ name, label, autoComplete, hint }) => {
          const id = `me-pw-${name}`;
          const isWrong = failure?.field === name;
          return (
            <div className="field" key={name}>
              <label className="label" htmlFor={id}>
                {label}
              </label>
              <input
                className="input"
                id={id}
                type="password"
                autoComplete={autoComplete}
                value={entry[name]}
                readOnly={busy}
                aria-invalid={isWrong ? 'true' : undefined}
                aria-describedby={[isWrong ? `${id}-e` : '', hint ? `${id}-h` : ''].filter(Boolean).join(' ') || undefined}
                onChange={(e) => setEntry({ ...entry, [name]: e.target.value })}
              />
              {hint ? (
                <span className="hint" id={`${id}-h`}>
                  {hint}
                </span>
              ) : null}
              <FieldError id={`${id}-e`} text={isWrong ? failure.text : null} />
            </div>
          );
        })}
        <FieldError id="me-pw-e" text={failure?.field === 'form' ? failure.text : null} />
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={close} disabled={busy}>
            취소
          </button>
          <Button type="submit" loading={busy}>
            바꾸기
          </Button>
        </div>
      </form>
    </Overlay>
  );
}

const SECRET_BOX = { padding: '8px 10px', overflowWrap: 'anywhere' } as const;

/** 새 인증 앱에 넣을 값을 글로 보이고(파트너 내 계정과 같다), 앱의 코드로 확인한다. 확인하기 전까지 지금 인증 앱이 그대로 쓰인다 */
export function TotpDialog({ otpauthUri, onConfirmed, onOver, onClose }: { otpauthUri: string; onConfirmed: (recoveryCodes: string[]) => void; onOver: (text: string) => void; onClose: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [isCopied, setCopied] = useState(false);
  const setupKey = setupKeyOf(otpauthUri);
  // 확인하는 동안 닫으면 새 복구 코드를 보지 못한다
  const close = () => (busy ? undefined : onClose());

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const typed = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(typed)) {
      setError('인증 앱에 보이는 숫자 6자리를 넣어 주세요');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onConfirmed(await confirmTotp(typed));
    } catch (cause) {
      const { text, isOver } = confirmFailureOf(cause);
      if (isOver) return onOver(text);
      setCode('');
      setError(text);
      setBusy(false);
    }
  }

  return (
    <Overlay onClose={close}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="me-totp-h" aria-describedby="me-totp-d" aria-busy={busy || undefined} style={{ maxWidth: 480 }} onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id="me-totp-h">
          인증 앱 다시 등록
        </h2>
        <p className="t-sm" id="me-totp-d">
          새 인증 앱에 설정 키나 등록 주소를 넣은 뒤, 앱에 보이는 6자리 코드를 넣어 주세요. 마치면 옛 인증 앱과 옛 복구 코드는 쓸 수 없습니다.
        </p>
        {setupKey ? (
          <div className="col" style={{ gap: 6 }}>
            <p className="label" id="me-totp-key-l">
              설정 키
            </p>
            <code className="code" aria-labelledby="me-totp-key-l" style={SECRET_BOX}>
              {setupKey.match(/.{1,4}/g)?.join(' ')}
            </code>
            <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => void copyText(setupKey).then(setCopied)}>
              {isCopied ? '복사했습니다' : '설정 키 복사'}
            </button>
          </div>
        ) : null}
        <div className="col" style={{ gap: 6 }}>
          <p className="label" id="me-totp-uri-l">
            등록 주소
          </p>
          <code className="code t-xs" aria-labelledby="me-totp-uri-l" style={SECRET_BOX}>
            {otpauthUri}
          </code>
        </div>
        <div className="field">
          <label className="label" htmlFor="me-totp-code">
            새 인증 앱의 6자리 코드
          </label>
          <input
            className="otp-input"
            id="me-totp-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            value={code}
            readOnly={busy}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'me-totp-e' : undefined}
            onChange={(e) => setCode(e.target.value)}
          />
          <FieldError id="me-totp-e" text={error} />
        </div>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={close} disabled={busy}>
            그만두기
          </button>
          <Button type="submit" loading={busy}>
            등록 마치기
          </Button>
        </div>
      </form>
    </Overlay>
  );
}

/** 새 복구 코드. 다시 볼 수 없으므로 보관했다고 답하기 전에는 닫지 않는다(Esc·바깥 누름도 같다) */
export function RecoveryCodesDialog({ codes, onClose }: { codes: readonly string[]; onClose: () => void }) {
  const [isSaved, setSaved] = useState(false);
  const [isCopied, setCopied] = useState(false);
  return (
    <Overlay>
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="me-codes-h" aria-describedby="me-codes-d" style={{ maxWidth: 480 }}>
        <h2 className="dialog-title" id="me-codes-h">
          새 복구 코드
        </h2>
        <p className="t-sm" id="me-codes-d">
          인증 앱을 쓸 수 없을 때 로그인하는 코드입니다. 코드마다 한 번만 쓸 수 있고, 이 창을 닫으면 다시 볼 수 없습니다. 옛 복구 코드는 이제 쓸 수 없습니다.
        </p>
        <ul className="code" aria-label="복구 코드" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: '6px 16px', padding: 14, margin: 0, listStyle: 'none' }}>
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => void copyText(codes.join('\n')).then(setCopied)}>
          {isCopied ? '복사했습니다' : '복구 코드 모두 복사'}
        </button>
        <label className="check-row t-sm">
          <input className="cb" type="checkbox" checked={isSaved} onChange={(e) => setSaved(e.target.checked)} />
          복구 코드를 안전한 곳에 보관했습니다
        </label>
        <div className="dialog-actions">
          <button className="btn btn-primary" type="button" disabled={!isSaved} onClick={onClose}>
            닫기
          </button>
        </div>
      </section>
    </Overlay>
  );
}
