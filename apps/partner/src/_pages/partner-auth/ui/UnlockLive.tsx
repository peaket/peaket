'use client';
// SCR-020 계정 잠금 풀기의 실제 판(/unlock#token=, d5 §6.1 '잠금 해제 화면', auth-controls §3.3, openapi POST /v1/partner/auth/unlocks).
// 열리자마자 주소에서 토큰을 지운다. 토큰과 코드는 이 부품의 메모리에만 두고, 풀었거나 더 쓸 수 없으면 지운다(ASVS v5.0.0-14.3.3).
// 로그인 화면으로는 보통 <a>로 문서를 새로 연다. 로그인 화면만 사람 확인의 외부 출처를 여는 CSP를 받는다(ADR-0519 결정 4, ADR-0455).
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { routes } from '@/shared/config/routes';
import { unlockAccount } from '../api/unlock';
import { forgetInviteLinkInRouter, takeInviteLink } from '../model/invite-token';
import { loginCodeValid, type LoginCodeMode } from '../model/login-live';
import { NO_LINK_END, UNLOCKED_TEXT, unlockFailureOf, type UnlockEnd } from '../model/unlock-live';
import { ResultBlock, TextButton } from './AuthFrame';

type View = { kind: 'opening' } | { kind: 'code' } | { kind: 'done' } | { kind: 'end'; end: UnlockEnd };

export function UnlockLive() {
  const [view, setView] = useState<View>({ kind: 'opening' });
  const unlockToken = useRef<string | null>(null);
  // StrictMode는 효과를 두 번 돌린다. 주소는 처음 한 번만 읽는다
  const linkRead = useRef(false);
  // 새 링크를 열면 번호를 올려 코드 칸을 새로 그리고, 앞 링크에서 늦게 온 답을 버린다
  const [linkNo, setLinkNo] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  function finish(next: View) {
    unlockToken.current = null;
    setView(next);
  }

  useEffect(() => {
    const read = (whenNone: () => void) => {
      const link = takeInviteLink(window);
      if (link.kind === 'none') {
        whenNone();
        return;
      }
      setLinkNo((n) => n + 1);
      if (link.kind === 'broken') {
        finish({ kind: 'end', end: NO_LINK_END });
        return;
      }
      unlockToken.current = link.token;
      setView({ kind: 'code' });
    };
    if (!linkRead.current) {
      linkRead.current = true;
      read(() => finish({ kind: 'end', end: NO_LINK_END }));
    }
    const settleAddress = () => setTimeout(() => forgetInviteLinkInRouter(window), 0);
    let timer = settleAddress();
    // 이 화면이 열린 탭에 새 링크를 붙여 넣으면 조각만 바뀌어 화면이 다시 열리지 않는다. 그때도 읽고 지운다
    const onHashChange = () => {
      read(() => {});
      clearTimeout(timer);
      timer = settleAddress();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('hashchange', onHashChange);
    };
    // 처음 그린 뒤 한 번만 건다. 안에서 부르는 함수는 ref와 setState만 쓴다
  }, []);

  useEffect(() => {
    // 끝 화면으로 바뀌면 누른 버튼이 사라져 초점을 잃으므로 제목으로 옮긴다
    if (view.kind === 'done' || view.kind === 'end') heading.current?.focus();
  }, [view.kind]);

  return (
    <>
      <h1 className="t-xl" id="ul-title" ref={heading} tabIndex={-1} style={{ outline: 'none' }}>
        계정 잠금 풀기
      </h1>

      {view.kind === 'code' ? (
        <UnlockForm key={linkNo} getToken={() => unlockToken.current} onUnlocked={() => finish({ kind: 'done' })} onEnd={(end) => finish({ kind: 'end', end })} />
      ) : null}

      {view.kind === 'done' ? (
        <div className="col" style={{ gap: 20 }}>
          <ResultBlock tone="success" icon="ic-check-circle" title="잠금을 풀었습니다" body={UNLOCKED_TEXT} role="status" />
          <a className="btn btn-primary btn-lg btn-block" href={routes.login()}>
            로그인
          </a>
        </div>
      ) : null}

      {view.kind === 'end' ? (
        <div className="col" style={{ gap: 20 }}>
          <ResultBlock tone="neutral" icon={view.end.icon} title={view.end.title} body={view.end.body} />
          <a className="btn btn-outline btn-lg btn-block" href={routes.login()}>
            로그인 화면으로
          </a>
        </div>
      ) : null}
    </>
  );
}

const CODE_FIELD = {
  totp: { label: '인증 앱의 6자리 코드', issue: '인증 앱의 6자리 코드를 적어 주세요', switchTo: '복구 코드로 풀기' },
  recovery: { label: '복구 코드', issue: '복구 코드 16자를 적어 주세요', switchTo: '인증 앱 코드로 풀기' },
} as const satisfies Record<LoginCodeMode, { label: string; issue: string; switchTo: string }>;

/** 코드 칸. 꼴이 틀리면 보내지 않는다(틀린 코드 세 번이면 링크가 무효가 된다) */
function UnlockForm({ getToken, onUnlocked, onEnd }: { getToken: () => string | null; onUnlocked: () => void; onEnd: (end: UnlockEnd) => void }) {
  const [mode, setMode] = useState<LoginCodeMode>('totp');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 같은 틱에 두 번 눌러도 요청이 둘 나가지 않게 state와 별개로 잠근다
  const sending = useRef(false);
  // 답을 기다리는 사이 다른 링크를 열었으면 앞 링크의 답을 버린다
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const token = getToken();
    if (sending.current || token === null) return;
    const typed = String(new FormData(e.currentTarget).get('code') ?? '').replace(/\s/g, '');
    if (!loginCodeValid(typed, mode)) {
      setError(CODE_FIELD[mode].issue);
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await unlockAccount({ unlockToken: token, code: typed });
      if (!isGone.current) onUnlocked();
    } catch (cause) {
      if (isGone.current) return;
      const failure = unlockFailureOf(cause);
      if (failure.kind === 'end') onEnd(failure.end);
      else {
        if (failure.isCodeWrong) setCode('');
        setError(failure.text);
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const field = {
    id: 'ul-code',
    name: 'code',
    type: 'text',
    autoFocus: true,
    value: code,
    readOnly: busy,
    onChange: (e: { target: { value: string } }) => setCode(e.target.value),
    'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': error ? 'ul-e' : 'ul-d',
  } as const;

  return (
    <div className="col" style={{ gap: 20 }}>
      <p className="t-sm" id="ul-d">
        인증 앱의 6자리 코드나 복구 코드를 넣으면 잠금이 풀립니다. 그 뒤 비밀번호와 인증 앱 코드로 로그인합니다.
      </p>
      <form className="col" style={{ gap: 16 }} aria-label="계정 잠금 풀기" aria-busy={busy || undefined} onSubmit={(e) => void onSubmit(e)}>
        <div className="field">
          <label className="label" htmlFor="ul-code">
            {CODE_FIELD[mode].label}
          </label>
          {mode === 'totp' ? (
            <input key="totp" className="otp-input" inputMode="numeric" autoComplete="one-time-code" maxLength={7} {...field} />
          ) : (
            <input key="recovery" className="input mono" autoComplete="off" spellCheck={false} maxLength={19} placeholder="XXXX-XXXX-XXXX-XXXX" {...field} />
          )}
          {error ? (
            <span className="error-msg" id="ul-e" role="alert">
              <i className="ic ic-alert-circle" aria-hidden="true" />
              {error}
            </span>
          ) : null}
        </div>
        <TextButton
          disabled={busy}
          onClick={() => {
            setMode(mode === 'totp' ? 'recovery' : 'totp');
            setCode('');
            setError(null);
          }}
        >
          {CODE_FIELD[mode].switchTo}
        </TextButton>
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy}>
          {busy ? <span className="spinner" aria-hidden="true" /> : null}
          잠금 풀기
        </button>
        {busy ? (
          <span className="sr-only" role="status">
            코드를 확인하고 있습니다
          </span>
        ) : null}
      </form>
    </div>
  );
}
