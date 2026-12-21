'use client';
// 마이페이지 > 계정 설정 > 입장 기기 관리(승인 설계: 활성 1대 + 예비, 최대 3대).
// 목록·이 기기 등록/활성 전환/삭제를 여기서 한다. 새 기기는 그 기기에서 로그인해 마이티켓을 열면 자동 등록되고, 상한이면 선택 모달을 거친다.
import { useCallback, useEffect, useId, useState } from 'react';
import { WebShellModal, webModalButtonClass } from '@peaket/ds/WebShell';
import {
  ADMISSION_CLEAR_ON_LOGOUT_KEY,
  ADMISSION_DEVICE_LIMIT,
  loadAdmissionDeviceKey,
  platformIcon,
  type AdmissionDeviceKey,
  type AdmissionDeviceUnsupportedReason,
  type AdmissionDeviceView,
} from '../../../entities/admission-device/index.ts';
import {
  activateAccountDevice,
  currentKeyId,
  ensureAdmissionDevice,
  listAccountAdmissionDevices,
  registerCurrentDeviceReplacing,
  removeAccountDevice,
} from '../client.ts';
import { admissionDeviceCapability } from '../capability.ts';
import { AdmissionDeviceLimitDialog } from './AdmissionDeviceLimitDialog.tsx';
import { AdmissionDeviceUnsupportedDialog } from './AdmissionDeviceUnsupportedDialog.tsx';

type Load = { kind: 'loading' } | { kind: 'ready'; items: AdmissionDeviceView[] } | { kind: 'error'; text: string };

function dateText(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  try {
    return new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
  } catch {
    return '';
  }
}

function useOffline(): boolean {
  const [offline, setOffline] = useState(typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return offline;
}

export interface AdmissionDevicesPanelProps {
  /** false면 미리보기: 서버를 부르지 않고 안내만 보인다 */
  live?: boolean;
}

export function AdmissionDevicesPanel({ live = true }: AdmissionDevicesPanelProps) {
  const id = useId();
  const offline = useOffline();
  const [load, setLoad] = useState<Load>({ kind: live ? 'loading' : 'ready', items: [] });
  const [myKey, setMyKey] = useState<string | undefined>(undefined);
  const [localKey, setLocalKey] = useState<AdmissionDeviceKey | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<AdmissionDeviceView | null>(null);
  const [limit, setLimit] = useState<{ key: AdmissionDeviceKey; devices: readonly AdmissionDeviceView[] } | null>(null);
  const [limitError, setLimitError] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState<AdmissionDeviceUnsupportedReason | null>(null);
  const [clearOnLogout, setClearOnLogout] = useState(() => {
    try {
      return localStorage.getItem(ADMISSION_CLEAR_ON_LOGOUT_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleClearOnLogout = (next: boolean) => {
    setClearOnLogout(next);
    try {
      if (next) localStorage.setItem(ADMISSION_CLEAR_ON_LOGOUT_KEY, '1');
      else localStorage.removeItem(ADMISSION_CLEAR_ON_LOGOUT_KEY);
    } catch {
      // 저장소를 못 쓰면 이 화면에서만 켜 둔다
    }
  };

  const refresh = useCallback(async () => {
    if (!live) return;
    setLoad({ kind: 'loading' });
    const [answer, keyId, stored] = await Promise.all([listAccountAdmissionDevices(), currentKeyId(), loadAdmissionDeviceKey()]);
    setMyKey(keyId);
    setLocalKey(stored);
    if (answer.kind === 'login') {
      window.location.assign('/login?next=%2Fmy%2Fsettings');
      return;
    }
    if (answer.kind === 'error') {
      setLoad({ kind: 'error', text: answer.text });
      return;
    }
    setLoad({ kind: 'ready', items: [...answer.items] });
  }, [live]);

  useEffect(() => {
    if (!live) return;
    if (offline) {
      setLoad({ kind: 'error', text: '인터넷에 연결되면 입장 기기를 관리할 수 있습니다' });
      return;
    }
    void refresh();
  }, [live, offline, refresh]);

  const registerThis = async () => {
    setBusy('register');
    setNotice(null);
    try {
      const state = await ensureAdmissionDevice();
      if (state.phase === 'ready' && state.device) {
        setNotice(state.warning ?? `${state.device.name}을(를) 입장 기기로 등록했습니다`);
        await refresh();
      } else if (state.phase === 'limit' && state.key && state.devices) {
        setLimit({ key: state.key, devices: state.devices });
        setLimitError(null);
      } else if (state.phase === 'unsupported') {
        setUnsupported(state.unsupported?.reason ?? 'unsupported-browser');
      } else if (state.phase === 'login') {
        window.location.assign('/login?next=%2Fmy%2Fsettings');
      } else {
        setNotice(state.error ?? '입장 기기를 등록하지 못했습니다');
      }
    } finally {
      setBusy(null);
    }
  };

  const activate = async (d: AdmissionDeviceView) => {
    setBusy(`activate:${d.deviceId}`);
    setNotice(null);
    try {
      const cap = await admissionDeviceCapability().catch(() => ({ ok: false as const, reason: 'unsupported-browser' as const }));
      if (!cap.ok) {
        setUnsupported(cap.reason);
        return;
      }
      const r = await activateAccountDevice(d.deviceId);
      if (r.kind === 'login') {
        window.location.assign('/login?next=%2Fmy%2Fsettings');
        return;
      }
      if (r.kind === 'error') {
        setNotice(r.text);
        return;
      }
      setNotice(r.frozenTicketCount > 0 ? `${d.name}을(를) 입장 기기로 바꿨습니다. 입장이 시작된 티켓 ${r.frozenTicketCount}장은 기존 기기에서만 QR이 열립니다` : `${d.name}을(를) 입장 기기로 바꿨습니다`);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const remove = async (d: AdmissionDeviceView) => {
    setBusy(`remove:${d.deviceId}`);
    setNotice(null);
    try {
      const r = await removeAccountDevice(d.deviceId);
      if (r.kind === 'login') {
        window.location.assign('/login?next=%2Fmy%2Fsettings');
        return;
      }
      if (r.kind === 'error') {
        setNotice(r.text);
        setConfirmRemove(null);
        return;
      }
      setConfirmRemove(null);
      setNotice(
        r.activeDevice
          ? `${d.name}을(를) 삭제했습니다. ${r.activeDevice.name}이(가) 입장 기기로 활성화되었습니다`
          : `${d.name}을(를) 삭제했습니다. 새 기기를 등록하면 입장 기기가 됩니다`,
      );
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  if (!live) {
    return (
      <section className="col gap-2 md:col-span-2" aria-labelledby={`${id}-h`}>
        <div className="section-title">
          <h2 id={`${id}-h`}>입장 기기</h2>
          <span className="t-sm muted">최대 {ADMISSION_DEVICE_LIMIT}대</span>
        </div>
        <p className="t-sm muted">마이티켓을 열면 이 기기가 자동으로 입장 기기로 등록됩니다. 실제 화면에서는 여기에서 활성 기기를 바꾸거나 기기를 삭제할 수 있습니다.</p>
      </section>
    );
  }

  const items = load.kind === 'ready' ? load.items : [];
  const current = myKey ? items.find((d) => d.keyId === myKey) : undefined;
  const actionDisabled = offline || busy !== null;

  return (
    <section className="col gap-2 md:col-span-2" aria-labelledby={`${id}-h`}>
      <div className="section-title">
        <h2 id={`${id}-h`}>입장 기기</h2>
        <span className="t-sm muted">
          최대 {ADMISSION_DEVICE_LIMIT}대 · 활성 1대
        </span>
      </div>
      <p className="t-sm muted">
        티켓 QR은 활성 입장 기기에서만 나옵니다. 새 기기에서 로그인해 마이티켓을 열면 자동으로 추가됩니다.
      </p>
      {offline ? (
        <p className="t-sm fw-b" role="status">
          인터넷에 연결되면 입장 기기를 관리할 수 있습니다
        </p>
      ) : null}
      {notice ? (
        <p className="t-sm" role="status">
          {notice}
        </p>
      ) : null}
      {load.kind === 'loading' ? (
        <p className="row t-sm muted" role="status" style={{ gap: 8, minHeight: 48 }}>
          <span className="spinner" aria-hidden="true" />
          입장 기기를 불러오는 중입니다
        </p>
      ) : load.kind === 'error' ? (
        <div className="col" style={{ gap: 8, alignItems: 'flex-start' }}>
          <p className="t-sm muted" role="status">
            {load.text}
          </p>
          {!offline ? (
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void refresh()}>
              다시 불러오기
            </button>
          ) : null}
        </div>
      ) : load.kind === 'ready' ? (
        <>
          {items.length === 0 ? <p className="t-sm muted">아직 등록된 입장 기기가 없습니다.</p> : null}
          <ul className="col" aria-label="입장 기기 목록">
            {items.map((d) => {
              const isThis = Boolean(myKey && d.keyId === myKey);
              const activating = busy === `activate:${d.deviceId}`;
              const removing = busy === `remove:${d.deviceId}`;
              return (
                <li key={d.deviceId} className="li">
                  <span className="state-icon" style={{ width: 40, height: 40 }} aria-hidden="true">
                    <i className={`ic ic-${platformIcon(d.platform)}`} aria-hidden="true" />
                  </span>
                  <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
                    <span className="row wrap" style={{ gap: 6 }}>
                      <strong className="t-sm fw-b">{d.name}</strong>
                      {d.active ? <span className="badge badge-primary">입장 기기</span> : <span className="badge">예비 기기</span>}
                      {isThis ? <span className="badge badge-outline">이 기기</span> : null}
                    </span>
                    <span className="t-xs muted">마지막 사용 {dateText(d.lastUsedAt)}</span>
                    {isThis && !d.active ? (
                      <button
                        className="btn btn-outline btn-sm self-start"
                        type="button"
                        disabled={actionDisabled}
                        aria-busy={activating || undefined}
                        onClick={() => void activate(d)}
                      >
                        {activating ? '변경 중…' : '이 기기를 입장 기기로 변경'}
                      </button>
                    ) : null}
                  </span>
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    disabled={actionDisabled}
                    aria-label={`${d.name} 입장 기기 삭제`}
                    aria-busy={removing || undefined}
                    onClick={() => setConfirmRemove(d)}
                  >
                    삭제
                  </button>
                </li>
              );
            })}
          </ul>
          {myKey && !current ? (
            <button
              className="btn btn-outline btn-sm self-start"
              type="button"
              disabled={actionDisabled}
              aria-busy={busy === 'register' || undefined}
              onClick={() => void registerThis()}
            >
              {busy === 'register' ? '등록 중…' : '이 기기를 입장 기기로 등록'}
            </button>
          ) : null}
          {!localKey ? (
            <button className="btn btn-text self-start" type="button" disabled={actionDisabled} aria-busy={busy === 'register' || undefined} onClick={() => void registerThis()}>
              새 기기 추가 · 이 기기를 등록
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </button>
          ) : null}
          <label className="check-row" htmlFor={`${id}-shared`}>
            <input className="cb" id={`${id}-shared`} type="checkbox" checked={clearOnLogout} onChange={(e) => toggleClearOnLogout(e.target.checked)} />
            로그아웃할 때 이 기기의 입장 기기 등록도 해제
          </label>
          <p className="t-xs muted">
            공용 기기라면 켜 두세요. 로그아웃하면 이 기기의 입장 키와 기기 등록을 지우고, 티켓 화면은 항상 지워집니다.
          </p>
        </>
      ) : null}

      {confirmRemove ? (
        <WebShellModal
          open
          onClose={() => (busy ? undefined : setConfirmRemove(null))}
          title="입장 기기를 삭제할까요?"
          describedBy={`${id}-rm-d`}
          maxWidth={460}
          actions={
            <>
              <button
                className={webModalButtonClass('primary')}
                type="button"
                aria-disabled={busy ? true : undefined}
                onClick={() => (busy ? undefined : void remove(confirmRemove))}
              >
                {busy ? '삭제 중…' : '삭제'}
              </button>
              <button className={webModalButtonClass('ghost')} type="button" disabled={busy !== null} onClick={() => setConfirmRemove(null)}>
                취소
              </button>
            </>
          }
        >
          <p className="t-sm fw-b" id={`${id}-rm-d`}>
            {confirmRemove.name}
          </p>
          <p className="t-sm">
            {confirmRemove.active
              ? '지금 활성 입장 기기입니다. 삭제하면 이 기기의 티켓 QR이 바로 사용할 수 없게 되고, 남은 예비 기기가 있으면 그 기기가 활성 입장 기기로 바뀝니다.'
              : '삭제하면 이 기기에서는 티켓 QR을 만들 수 없게 됩니다.'}
          </p>
          {confirmRemove.keyId === myKey ? <p className="t-sm muted">지금 보고 있는 기기의 입장 키도 함께 지워집니다.</p> : null}
        </WebShellModal>
      ) : null}

      {limit ? (
        <AdmissionDeviceLimitDialog
          open
          devices={limit.devices}
          keyId={limit.key.keyId}
          busy={busy === 'register'}
          error={limitError}
          onClose={() => {
            if (busy !== null) return;
            setLimit(null);
            setLimitError(null);
          }}
          onConfirm={(deviceId) => {
            setBusy('register');
            setLimitError(null);
            void (async () => {
              const next = await registerCurrentDeviceReplacing(limit.key, deviceId);
              if (next.phase === 'ready' && next.device) {
                setLimit(null);
                setNotice(next.warning ?? `${next.device.name}을(를) 입장 기기로 등록했습니다`);
                await refresh();
              } else if (next.phase === 'unsupported') {
                setLimit(null);
                setUnsupported(next.unsupported?.reason ?? 'unsupported-browser');
              } else if (next.phase === 'login') {
                window.location.assign('/login?next=%2Fmy%2Fsettings');
              } else {
                setLimitError(next.error ?? '입장 기기를 등록하지 못했습니다');
              }
              setBusy(null);
            })();
          }}
        />
      ) : null}
      {unsupported ? (
        <AdmissionDeviceUnsupportedDialog
          open
          reason={unsupported}
          nextPath="/my/settings"
          onClose={() => setUnsupported(null)}
        />
      ) : null}
    </section>
  );
}
