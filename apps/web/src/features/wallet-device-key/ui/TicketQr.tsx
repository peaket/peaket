'use client';
// 마이 티켓의 QR 자리(ADR-0685, d5 §5.13). 이 기기의 키가 그 표에 이어졌을 때만 QR을 그리고, 아니면 관객이 할 일을 보인다.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { REAUTH_START_UNAVAILABLE } from '@/shared/lib/reauth-failure';
import type { AdmissionDeviceKey } from '../../../entities/admission-device/index.ts';
import { linkedProvider, tabStore } from '../reauth-browser';
import { leaveForWalletReauth, WALLET_REAUTH_KEY, type WalletReauthReason } from '../reauth-return';
import { markTicketConnected } from '../store';
import { finishTicketConnect, ticketQrStateOf, type TicketConnectResult } from '../ticket-connect';
import { AccountDeviceQr, type AccountDeviceQrProps } from './AccountDeviceQr';
import { CARD } from './qr-card';

export interface TicketBinding {
  boundKeyId: string | null | undefined;
  entryStarted: boolean;
}

export interface TicketQrProps extends AccountDeviceQrProps {
  binding?: TicketBinding;
  /** 부스 재발급으로 가는 버튼 */
  boothReissue?: ReactNode;
}

export function TicketQr({ binding, boothReissue, ...qr }: TicketQrProps) {
  const { admission, ticketId, offline = false } = qr;
  const { result, isFinishing } = useTicketConnect(ticketId, admission.key);

  if (!admission.key || admission.phase === 'loading' || admission.phase === 'login') return <AccountDeviceQr {...qr} />;
  if (isFinishing) return <WaitingCard text="이 기기로 티켓을 열고 있습니다…" />;
  if (result.kind === 'booth-waiting') return <BoothWaitingCard ticketId={ticketId} boothRequestId={result.boothRequestId} offline={offline} />;

  const boundKeyId = result.kind === 'connected' ? admission.key.keyId : binding?.boundKeyId;
  // 이 표에 이어진 기기면 계정의 활성 기기가 아니거나 등록 확인이 실패했어도 QR을 그린다(부스에서 다시 받은 예비 기기)
  if (boundKeyId === admission.key.keyId) return <AccountDeviceQr {...qr} admission={{ phase: 'ready', key: admission.key, active: true }} />;

  const state = result.kind === 'booth' ? 'booth' : ticketQrStateOf({ boundKeyId, deviceKeyId: admission.key.keyId, isActiveDevice: admission.active === true, entryStarted: binding?.entryStarted ?? false });
  if (state === 'booth') return <BoothCard action={boothReissue} />;
  if (state === 'connect') return <ConnectCard ticketId={ticketId} offline={offline} {...(result.kind === 'again' ? { notice: result.text } : {})} />;
  return <AccountDeviceQr {...qr} />;
}

/** 재인증에서 돌아왔으면 이 기기의 키를 그 표에 잇는다. 이어진 것은 저장된 표에도 적어 인터넷이 끊겨도 QR이 나온다 */
function useTicketConnect(ticketId: string, key: AdmissionDeviceKey | undefined): { result: TicketConnectResult; isFinishing: boolean } {
  const [result, setResult] = useState<TicketConnectResult>({ kind: 'none' });
  const [isFinishing, setIsFinishing] = useState(false);
  const startedKeyId = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!key || startedKeyId.current === key.keyId) return;
    startedKeyId.current = key.keyId;
    if (tabStore.getItem(WALLET_REAUTH_KEY) === null) return;
    setIsFinishing(true);
    void finishTicketConnect(ticketId, { key, store: tabStore, now: () => Date.now() })
      .then(async (finished) => {
        if (finished.kind === 'connected') await markTicketConnected(ticketId, key.keyId);
        setResult(finished);
      })
      .catch(() => setResult({ kind: 'again', text: '이 기기로 열지 못했습니다. 잠시 뒤 다시 해 주세요' }))
      .finally(() => setIsFinishing(false));
  }, [ticketId, key]);

  return { result, isFinishing };
}

function WaitingCard({ text }: { text: string }) {
  return (
    <div className={CARD} style={{ minHeight: 400 }} aria-busy="true">
      <p className="t-sm muted">{text}</p>
    </div>
  );
}

function StateIcon({ name }: { name: 'phone' | 'clock' }) {
  return (
    <span className="state-icon is-primary">
      <i className={`ic ic-${name}`} aria-hidden="true" />
    </span>
  );
}

function ConnectCard({ ticketId, offline, notice }: { ticketId: string; offline: boolean; notice?: string }) {
  return (
    <div className={CARD} style={{ minHeight: 400 }} role="status">
      {notice ? (
        <p className="t-sm fw-b" role="alert">
          {notice}
        </p>
      ) : null}
      <StateIcon name="phone" />
      <p className="t-md fw-b">다시 로그인하면 이 기기에서 입장 QR이 열립니다</p>
      <p className="t-sm muted">입장이 시작된 뒤 처음 여는 티켓이라 본인인지 한 번 더 확인합니다. 연 뒤에는 다른 기기로 옮길 수 없습니다.</p>
      <ReauthButton ticketId={ticketId} reason="ISSUE" offline={offline}>
        다시 로그인하고 QR 열기
      </ReauthButton>
      <p className="t-xs muted">열면 계정 이메일로 알려 드립니다.</p>
    </div>
  );
}

function BoothCard({ action }: { action: ReactNode }) {
  return (
    <div className={CARD} style={{ minHeight: 400 }} role="status">
      <StateIcon name="phone" />
      <p className="t-md fw-b">이 티켓의 입장 QR은 다른 기기에서 열립니다</p>
      <p className="t-sm muted">그 기기를 쓸 수 없으면 공연장의 현장 부스에서 본인확인을 하고 이 기기로 다시 받을 수 있습니다.</p>
      {action}
    </div>
  );
}

function BoothWaitingCard({ ticketId, boothRequestId, offline }: { ticketId: string; boothRequestId: string; offline: boolean }) {
  return (
    <div className={CARD} style={{ minHeight: 400 }} role="status">
      <StateIcon name="clock" />
      <p className="t-md fw-b">현장 책임자가 부스 코드를 찍기를 기다리는 중입니다</p>
      <p className="t-sm muted">책임자가 코드를 찍은 뒤 다시 로그인하면 이 기기에서 QR이 열립니다.</p>
      <ReauthButton ticketId={ticketId} reason="BOOTH" boothRequestId={boothRequestId} offline={offline}>
        다시 로그인하고 QR 열기
      </ReauthButton>
    </div>
  );
}

function ReauthButton({ ticketId, reason, boothRequestId, offline, children }: { ticketId: string; reason: WalletReauthReason; boothRequestId?: string; offline: boolean; children: ReactNode }) {
  const [isLeaving, setIsLeaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const disabled = isLeaving || offline;

  const leave = async () => {
    setIsLeaving(true);
    setFailure(null);
    try {
      const provider = await linkedProvider();
      if (!provider) {
        setFailure('다시 로그인할 수단을 찾지 못했습니다. 로그인 수단을 확인한 뒤 다시 시도해 주세요');
        return;
      }
      leaveForWalletReauth({ ticketId, reason, ...(boothRequestId ? { boothRequestId } : {}) }, { store: tabStore, now: () => Date.now(), provider });
    } catch {
      setFailure(REAUTH_START_UNAVAILABLE);
    } finally {
      setIsLeaving(false);
    }
  };

  return (
    <>
      <button className="btn btn-primary btn-lg btn-block" type="button" aria-disabled={disabled ? true : undefined} onClick={() => (disabled ? undefined : void leave())}>
        {isLeaving ? '이동 중…' : children}
      </button>
      {offline ? <p className="t-xs muted">인터넷에 연결되면 할 수 있습니다.</p> : null}
      {failure ? (
        <p className="t-sm fw-b" role="alert">
          {failure}
        </p>
      ) : null}
    </>
  );
}
