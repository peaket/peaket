'use client';
// 내 계정의 패스키 줄(d5 §6.1 ⑦, POL-020, ADR-0206): 목록, 등록(재인증 → 이름 → 브라우저 창), 지우기(재인증).
// 재인증 토큰은 이름을 정하는 동안만 이 부품에 둔다. 등록이 실패하거나 닫으면 버리고, 다시 하려면 재인증부터다.
import { useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePartnerAccount } from '@/entities/partner-session';
import { isNotFound } from '@/shared/api/problem';
import { securitySettingsQuery } from '@/shared/api/queries/account';
import { ErrorCard } from '@/shared/ui/Async';
import { Modal } from '@/shared/ui/Modal';
import { deletePasskey, passkeysQuery, registerPasskey } from '../../api/passkeys';
import { LAST_PASSKEY_TEXT, passkeyFailureText, passkeyNameOf, passkeyViewsOf, PASSKEY_UNSUPPORTED_TEXT, type PasskeyView } from '../../model/passkeys-live';
import { SecurityRow } from '../SecurityRow';
import { ReauthDialog } from './ReauthDialog';

type Flow =
  | { kind: 'closed' }
  /** error는 앞선 등록이 실패한 까닭이다 */
  | { kind: 'register-reauth'; error: string | null }
  | { kind: 'register-name'; reauthToken: string }
  | { kind: 'delete'; passkey: PasskeyView };

const CLOSED: Flow = { kind: 'closed' };

const canCreatePasskey = () => typeof navigator !== 'undefined' && typeof navigator.credentials?.create === 'function';

/** knownCount는 보안 요약이 준 패스키 수다. 목록을 읽지 못한 동안 재인증에 패스키가 필요한지 정한다 */
export function PasskeyRow({ knownCount }: { knownCount: number }) {
  const { session } = usePartnerAccount();
  const queryClient = useQueryClient();
  const list = useQuery(passkeysQuery);
  const passkeys = list.data ? passkeyViewsOf(list.data) : null;
  const [flow, setFlow] = useState<Flow>(CLOSED);
  const [isUnsupported, setIsUnsupported] = useState(false);

  const passkeyCount = passkeys?.length ?? knownCount;
  // 역할을 모르면 막지 않고 서버의 409 last-passkey에 맡긴다
  const isLastOfAdmin = passkeys?.length === 1 && session.status === 'ready' && session.value.role === 'partner_admin';
  const close = () => setFlow(CLOSED);

  function finish() {
    close();
    // 보안 요약에도 패스키 수가 있다
    for (const { queryKey } of [passkeysQuery, securitySettingsQuery]) void queryClient.invalidateQueries({ queryKey });
  }

  function startRegister() {
    const canCreate = canCreatePasskey();
    setIsUnsupported(!canCreate);
    if (canCreate) setFlow({ kind: 'register-reauth', error: null });
  }

  async function remove(passkey: PasskeyView, reauthToken: string) {
    try {
      await deletePasskey(passkey.id, reauthToken);
    } catch (e) {
      // 다른 창에서 먼저 지웠다. 목록만 맞추면 된다
      if (!isNotFound(e)) throw e;
    }
    finish();
  }

  return (
    <>
      <SecurityRow
        title="패스키"
        wideBody
        action={
          <button className="btn btn-outline btn-sm" type="button" aria-haspopup="dialog" aria-describedby="pk-live-h" onClick={startRegister}>
            패스키 등록
          </button>
        }
      >
        {list.isError ? <ErrorCard error={list.error} onRetry={() => void list.refetch()} fallback="패스키 목록을 불러오지 못했습니다" /> : null}
        {list.isPending ? (
          <p className="t-sm muted" role="status">
            패스키를 불러오는 중입니다
          </p>
        ) : null}
        {passkeys ? <p className="t-sm">{passkeys.length > 0 ? `등록된 패스키 ${passkeys.length}개` : '등록된 패스키 없음'}</p> : null}
        {passkeys?.map((k) => (
          <div
            key={k.id}
            className="row"
            style={{ gap: 10, padding: '6px 6px 6px 12px', borderRadius: 'var(--r-md)', background: 'var(--surface-muted)', alignSelf: 'stretch' }}
          >
            <i className="ic ic-key ic-16 muted" aria-hidden="true" />
            <span className="t-sm grow break-all">
              {k.name} · {k.registeredText} · {k.lastUsedText}
            </span>
            <button
              className="btn btn-outline btn-sm"
              type="button"
              aria-haspopup="dialog"
              aria-label={`${k.name} 패스키 지우기`}
              aria-disabled={isLastOfAdmin || undefined}
              aria-describedby={isLastOfAdmin ? 'pk-live-last-h' : undefined}
              onClick={isLastOfAdmin ? undefined : () => setFlow({ kind: 'delete', passkey: k })}
            >
              지우기
            </button>
          </div>
        ))}
        {isLastOfAdmin ? (
          <p className="row t-xs" id="pk-live-last-h" style={{ gap: 6, alignItems: 'flex-start' }}>
            <i className="ic ic-info ic-16 muted" aria-hidden="true" />
            {LAST_PASSKEY_TEXT}
          </p>
        ) : null}
        {isUnsupported ? (
          <span className="error-msg" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            {PASSKEY_UNSUPPORTED_TEXT}
          </span>
        ) : null}
        <p className="t-xs muted" id="pk-live-h">
          패스키는 인증 앱을 대신하지 않습니다. 정산 계좌 변경·명단 내려받기·역할 변경을 할 때 한 번 더 확인하는 데 씁니다
        </p>
      </SecurityRow>

      {flow.kind === 'register-reauth' ? (
        <ReauthDialog
          before="패스키를 등록하기 전에"
          passkeyCount={passkeyCount}
          initialError={flow.error}
          run={(reauthToken) => setFlow({ kind: 'register-name', reauthToken })}
          onClose={close}
        />
      ) : null}
      {flow.kind === 'register-name' ? (
        <PasskeyNameDialog
          register={(name) => registerPasskey(flow.reauthToken, name)}
          onRegistered={finish}
          onFailed={(e) => setFlow({ kind: 'register-reauth', error: passkeyFailureText(e) })}
          onClose={close}
        />
      ) : null}
      {flow.kind === 'delete' ? (
        <ReauthDialog
          before={`'${flow.passkey.name}' 패스키를 지우기 전에`}
          passkeyCount={passkeyCount}
          run={(reauthToken) => remove(flow.passkey, reauthToken)}
          failureText={passkeyFailureText}
          onClose={close}
        />
      ) : null}
    </>
  );
}

interface PasskeyNameDialogProps {
  register: (name: string | null) => Promise<void>;
  onRegistered: () => void;
  onFailed: (e: unknown) => void;
  onClose: () => void;
}

/** 이름을 정하고 브라우저의 패스키 창을 띄운다. 비워 두면 서버가 이름을 붙인다 */
function PasskeyNameDialog({ register, onRegistered, onFailed, onClose }: PasskeyNameDialogProps) {
  const [name, setName] = useState('');
  const [issue, setIssue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending.current) return;
    const typed = passkeyNameOf(name);
    if ('issue' in typed) {
      setIssue(typed.issue);
      return;
    }
    sending.current = true;
    setIssue(null);
    setBusy(true);
    try {
      await register(typed.name);
      onRegistered();
    } catch (cause) {
      onFailed(cause);
    }
  }

  return (
    <Modal id="passkey-name" defaultOpen persistent labelledBy="pk-name-t" describedBy="pk-name-d" maxWidth={440}>
      <h2 className="dialog-title" id="pk-name-t">
        패스키 등록
      </h2>
      <p className="t-sm" id="pk-name-d">
        어느 기기의 패스키인지 알아볼 이름을 정합니다. 다음을 누르면 브라우저의 패스키 창이 열립니다.
      </p>
      <form className="col" style={{ gap: 16 }} aria-labelledby="pk-name-t" aria-busy={busy || undefined} onSubmit={(e) => void onSubmit(e)}>
        <div className="field">
          <label className="label" htmlFor="pk-name">
            패스키 이름
          </label>
          <input
            className="input"
            id="pk-name"
            type="text"
            autoComplete="off"
            placeholder="사무실 노트북"
            value={name}
            readOnly={busy}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={issue ? 'true' : undefined}
            aria-describedby={issue ? 'pk-name-e pk-name-h' : 'pk-name-h'}
          />
          {issue ? (
            <span className="error-msg" id="pk-name-e" role="alert">
              <i className="ic ic-alert-circle" aria-hidden="true" />
              {issue}
            </span>
          ) : null}
          <span className="hint" id="pk-name-h">
            30자까지, 비워 둘 수 있습니다
          </span>
        </div>
        {busy ? (
          <p className="t-sm muted" role="status">
            브라우저의 패스키 창에서 확인해 주세요
          </p>
        ) : null}
        <div className="dialog-actions">
          {/* 브라우저 창이 떠 있는 동안 닫으면 등록됐는지 알 수 없다. 그 창에서 그만둘 수 있다 */}
          <button className="btn btn-outline" type="button" disabled={busy} onClick={onClose}>
            닫기
          </button>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? <span className="spinner" aria-hidden="true" /> : <i className="ic ic-key" aria-hidden="true" />}
            다음
          </button>
        </div>
      </form>
    </Modal>
  );
}
