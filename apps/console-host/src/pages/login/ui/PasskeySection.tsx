// 내 계정(/me)의 패스키 줄(SCR-028, d5 §7.1 '패스키 줄', D25-30): 목록, 등록(재인증 → 이름 → 브라우저 창), 지우기(재인증).
// 재인증 토큰은 이름을 정하는 동안만 이 부품에 둔다. 실패하거나 닫으면 버리고, 다시 하려면 재인증부터다.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@peaket/ds/Button';
import { PASSKEY_SECTION_ID } from '@/features/admin-reauth/PasskeyHelp';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { Overlay } from '@/shared/ui/Overlay';
import { deletePasskey, LAST_PASSKEY_TEXT, needsPasskey, passkeyFailureText, passkeyNameOf, passkeysChanged, passkeysQuery, registerPasskey, UNSUPPORTED_TEXT, type PasskeyView } from '../model/passkeys';

type Flow =
  | { kind: 'closed' }
  | { kind: 'register-reauth' }
  | { kind: 'register-name'; reauthToken: string }
  | { kind: 'delete-reauth'; passkey: PasskeyView };

const CLOSED: Flow = { kind: 'closed' };

export function PasskeySection({ role }: { role: string }) {
  const queryClient = useQueryClient();
  const { data: passkeys, isError, isPending, refetch } = useQuery(passkeysQuery);
  const [flow, setFlow] = useState<Flow>(CLOSED);
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { hash } = useLocation();
  // 재인증 창의 링크로 왔으면 이 줄부터 보인다
  useEffect(() => {
    if (hash !== `#${PASSKEY_SECTION_ID}`) return;
    heading.current?.scrollIntoView({ block: 'start' });
    heading.current?.focus();
  }, [hash]);

  const count = passkeys?.length ?? 0;
  const isLast = count === 1 && needsPasskey(role);
  const hint = count > 0 ? '비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 창에서 등록한 패스키로 확인해 주세요.' : '비밀번호와 인증 앱의 6자리 코드를 넣어 주세요.';

  function end(next: { text: string; isError: boolean } | null) {
    setFlow(CLOSED);
    setNotice(next);
    void passkeysChanged(queryClient);
  }

  function startRegister() {
    const canCreate = typeof navigator !== 'undefined' && typeof navigator.credentials?.create === 'function';
    setNotice(canCreate ? null : { text: UNSUPPORTED_TEXT, isError: true });
    if (canCreate) setFlow({ kind: 'register-reauth' });
  }

  async function run(work: Promise<void>, doneText: string) {
    try {
      await work;
      end({ text: doneText, isError: false });
    } catch (e) {
      end({ text: passkeyFailureText(e), isError: true });
    }
  }

  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <h3 className="t-md" id={PASSKEY_SECTION_ID} ref={heading} tabIndex={-1}>
          패스키
        </h3>
        <button className="btn btn-outline btn-sm" type="button" aria-haspopup="dialog" aria-describedby="me-pk-hint" disabled={!passkeys} onClick={startRegister}>
          패스키 등록
        </button>
      </div>
      <p className="t-xs muted" id="me-pk-hint">
        패스키는 인증 앱을 대신하지 않습니다. 위험 명령과 승인을 할 때 한 번 더 확인하는 데 씁니다.
      </p>
      {isPending ? (
        <p className="t-sm muted" role="status">
          패스키를 불러오는 중입니다…
        </p>
      ) : null}
      {isError && !passkeys ? (
        <div className="row wrap" role="alert" style={{ gap: 8 }}>
          <span className="t-sm">패스키 목록을 불러오지 못했습니다</span>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void refetch()}>
            다시 시도
          </button>
        </div>
      ) : null}
      {passkeys ? <p className="t-sm">{count > 0 ? `등록된 패스키 ${count}개` : '등록된 패스키 없음'}</p> : null}
      {count > 0 ? (
        <ul className="col" style={{ gap: 6 }}>
          {passkeys?.map((k) => (
            <li key={k.id} className="row between" style={{ gap: 10 }}>
              <span className="t-sm grow break-all">
                {k.name} · {k.registeredText} · {k.lastUsedText}
              </span>
              <button
                className="btn btn-outline btn-sm"
                type="button"
                aria-haspopup="dialog"
                aria-label={`${k.name} 패스키 지우기`}
                aria-disabled={isLast || undefined}
                aria-describedby={isLast ? 'me-pk-last' : undefined}
                onClick={isLast ? undefined : () => (setNotice(null), setFlow({ kind: 'delete-reauth', passkey: k }))}
              >
                지우기
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {isLast ? (
        <p className="t-xs" id="me-pk-last">
          {LAST_PASSKEY_TEXT}
        </p>
      ) : null}
      {notice ? (
        <p className="t-sm" role={notice.isError ? 'alert' : 'status'} style={notice.isError ? { color: 'var(--danger)' } : undefined}>
          {notice.text}
        </p>
      ) : null}

      <ReauthDialog
        open={flow.kind === 'register-reauth' || flow.kind === 'delete-reauth'}
        act="ACCOUNT_SECURITY"
        hasPasskey={count > 0}
        title={flow.kind === 'delete-reauth' ? `'${flow.passkey.name}' 패스키를 지우기 전에 다시 인증해 주세요` : '패스키를 등록하기 전에 다시 인증해 주세요'}
        description={flow.kind === 'delete-reauth' ? `지운 패스키로는 더 확인할 수 없습니다. ${hint}` : hint}
        onDone={(reauthToken) => {
          if (flow.kind !== 'delete-reauth') return setFlow({ kind: 'register-name', reauthToken });
          setFlow(CLOSED);
          void run(deletePasskey(flow.passkey.id, reauthToken), `'${flow.passkey.name}' 패스키를 지웠습니다`);
        }}
        // 다른 창에서 패스키를 더했거나 지웠을 수 있다. 다음 시도는 새 목록으로 패스키를 물을지 정한다
        onFailed={() => void passkeysChanged(queryClient)}
        onClose={() => setFlow(CLOSED)}
      />
      {flow.kind === 'register-name' ? (
        <PasskeyNameDialog onSubmit={(name) => run(registerPasskey(flow.reauthToken, name), '패스키를 등록했습니다')} onClose={() => setFlow(CLOSED)} />
      ) : null}
    </div>
  );
}

/** 이름을 정하고 브라우저의 패스키 창을 띄운다. 비워 두면 서버가 이름을 붙인다 */
function PasskeyNameDialog({ onSubmit, onClose }: { onSubmit: (name: string | null) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState('');
  const [issue, setIssue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 브라우저 창이 떠 있는 동안 닫으면 등록됐는지 알 수 없다. 그 창에서 그만둘 수 있다
  const close = () => (busy ? undefined : onClose());

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const typed = passkeyNameOf(name);
    if ('issue' in typed) {
      setIssue(typed.issue);
      return;
    }
    setIssue(null);
    setBusy(true);
    void onSubmit(typed.name);
  }

  return (
    <Overlay onClose={close}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="pk-name-h" aria-describedby="pk-name-d" aria-busy={busy || undefined} style={{ maxWidth: 460 }} onSubmit={submit}>
        <h2 className="dialog-title" id="pk-name-h">
          패스키 등록
        </h2>
        <p className="t-sm" id="pk-name-d">
          어느 기기의 패스키인지 알아볼 이름을 정합니다. 다음을 누르면 브라우저의 패스키 창이 열립니다.
        </p>
        <label className="field">
          <span className="label">패스키 이름(30자까지, 비워 둘 수 있습니다)</span>
          <input className="input" type="text" autoComplete="off" placeholder="사무실 노트북" value={name} readOnly={busy} aria-invalid={issue ? 'true' : undefined} aria-describedby={issue ? 'pk-name-e' : undefined} onChange={(e) => setName(e.target.value)} />
        </label>
        {issue ? (
          <p className="t-sm" id="pk-name-e" role="alert" style={{ color: 'var(--danger)' }}>
            {issue}
          </p>
        ) : null}
        {busy ? (
          <p className="t-sm muted" role="status">
            브라우저의 패스키 창에서 확인해 주세요
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={close} disabled={busy}>
            취소
          </button>
          <Button type="submit" loading={busy}>
            다음
          </Button>
        </div>
      </form>
    </Overlay>
  );
}
