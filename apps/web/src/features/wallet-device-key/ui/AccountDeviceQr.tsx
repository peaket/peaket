'use client';
// 계정 입장 기기 키로 그리는 회전 QR과 기기 상태 안내(ADR-0493). 표마다 이어진 키를 가르는 일은 TicketQr이 먼저 한다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { QrPattern, QrStatus, useScreenWakeLock } from '@peaket/ds/RotatingQR';
import { browserClock } from '@/shared/lib/clock';
import type { AdmissionDeviceLiveState } from '../../../entities/admission-device/index.ts';
import { createQrFrame, msUntilNextQrFrame, qrClockText, qrFrameStale, qrTimeSeconds, type QrFrame } from '../frame';
import { qrMatrix } from '../qr-matrix';
import { keyIdFromBase64Url } from '../qr-v1';
import { requestPersistentStorage } from '../store';
import { holdQrLock } from '../update-hold';
import { CARD } from './qr-card';

export interface AccountDeviceQrProps {
  ticketId: string;
  label: string;
  maxWidth?: number;
  offline?: boolean;
  admission: AdmissionDeviceLiveState;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : '알 수 없는 오류입니다');

export function AccountDeviceQr({ ticketId, label, maxWidth = 324, offline = false, admission }: AccountDeviceQrProps) {
  const [frame, setFrame] = useState<QrFrame | null>(null);
  const [matrix, setMatrix] = useState<ReturnType<typeof qrMatrix> | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activateError, setActivateError] = useState<string | null>(null);
  const mounted = useRef(true);
  const key = admission.key;
  const qrAllowed = (admission.phase === 'ready' || admission.phase === 'offline') && admission.active === true && key !== undefined;

  useScreenWakeLock(qrAllowed);
  useEffect(() => holdQrLock(typeof navigator === 'undefined' ? undefined : navigator.locks), []);
  useEffect(() => {
    mounted.current = true;
    void requestPersistentStorage();
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(
    async (atMs: number) => {
      if (!qrAllowed || !key) return;
      try {
        const signer = { privateKey: key.privateKey, keyId: keyIdFromBase64Url(key.keyId), keyIdText: key.keyId };
        const next = await createQrFrame(signer, ticketId, qrTimeSeconds(atMs));
        if (!mounted.current) return;
        setFrame(next);
        setMatrix(qrMatrix(next.text));
        setStale(false);
      } catch {
        if (!mounted.current) return;
        setStale(true);
      }
    },
    [qrAllowed, key, ticketId],
  );

  useEffect(() => {
    if (!qrAllowed) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const now = browserClock().now();
      setNowMs(now);
      await refresh(now);
      if (cancelled) return;
      timer = setTimeout(() => void tick(), msUntilNextQrFrame(browserClock().now()));
    };
    browserClock().reset();
    void tick();
    const ticker = setInterval(() => setNowMs(browserClock().now()), 1000);
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      browserClock().reset();
      const now = browserClock().now();
      setNowMs(now);
      void refresh(now);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      clearInterval(ticker);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [qrAllowed, refresh]);

  if (!qrAllowed) {
    if (admission.phase === 'loading' || admission.phase === 'limit') {
      return (
        <div className={CARD} style={{ minHeight: 400 }} aria-busy="true">
          <p className="t-sm muted">{admission.phase === 'limit' ? '입장 기기 등록 한도를 확인하고 있습니다…' : '입장 QR을 준비하고 있습니다…'}</p>
        </div>
      );
    }
    if (admission.phase === 'login') {
      return (
        <div className={CARD} style={{ minHeight: 400 }} aria-busy="true">
          <p className="t-sm muted">로그인 화면으로 이동합니다…</p>
        </div>
      );
    }
    if (admission.phase === 'offline') {
      return (
        <div className={CARD} style={{ minHeight: 400 }} role="status">
          <span className="state-icon is-primary" aria-hidden="true">
            <i className="ic ic-device" aria-hidden="true" />
          </span>
          <p className="t-md fw-b">{key ? '이 기기는 예비 입장 기기입니다' : '오프라인에서는 새 입장 기기를 등록할 수 없습니다'}</p>
          <p className="t-sm muted">{key ? '입장 기기로 바꾸려면 인터넷에 연결해 주세요. 이미 등록한 활성 기기에서만 오프라인 QR이 열립니다.' : '인터넷에 연결하면 이 기기가 자동으로 입장 기기로 등록됩니다.'}</p>
        </div>
      );
    }
    if (admission.phase === 'unsupported') {
      return (
        <div className={CARD} style={{ minHeight: 400 }} role="status">
          <span className="state-icon is-warning" aria-hidden="true">
            <i className="ic ic-alert-circle" aria-hidden="true" />
          </span>
          <p className="t-md fw-b">이 브라우저에서는 입장 QR를 만들 수 없습니다</p>
          <p className="t-sm muted">안전한 기기 키를 저장할 수 없어 입장 기기를 등록하지 않았습니다. 지원 브라우저로 접속해 주세요. 티켓 조회와 예매는 계속 쓸 수 있습니다.</p>
        </div>
      );
    }
    if (admission.phase === 'error') {
      return (
        <div className={CARD} style={{ minHeight: 400 }} role="alert">
          <span className="state-icon is-danger" aria-hidden="true">
            <i className="ic ic-alert-circle" aria-hidden="true" />
          </span>
          <p className="t-md fw-b">입장 QR을 만들지 못했습니다</p>
          <p className="t-sm muted">{admission.error ?? '입장 기기 등록을 확인하지 못했습니다'}</p>
          {admission.retry ? (
            <button className="btn btn-outline btn-block" type="button" onClick={() => admission.retry?.()}>
              다시 시도
            </button>
          ) : null}
        </div>
      );
    }
    // ready이지만 활성 기기가 아니다(예비 기기)
    const disabled = offline || busy;
    return (
      <div className={CARD} style={{ minHeight: 400 }} role="status">
        <span className="state-icon is-primary" aria-hidden="true">
          <i className="ic ic-device" aria-hidden="true" />
        </span>
        <p className="t-md fw-b">이 기기는 예비 입장 기기입니다</p>
        <p className="t-sm muted">티켓 QR은 활성 입장 기기 한 대에서만 나옵니다. 이 기기에서 QR을 보여 주려면 입장 기기로 바꿔 주세요.</p>
        {activateError ? (
          <p className="t-sm fw-b" role="alert">
            {activateError}
          </p>
        ) : null}
        <button
          className="btn btn-primary btn-lg btn-block"
          type="button"
          aria-disabled={disabled ? true : undefined}
          aria-busy={busy || undefined}
          onClick={() => {
            if (disabled) return;
            setBusy(true);
            setActivateError(null);
            void Promise.resolve(admission.activate?.())
              .catch((e) => {
                if (mounted.current) setActivateError(errorText(e));
              })
              .finally(() => {
                if (mounted.current) setBusy(false);
              });
          }}
        >
          {busy ? '변경 중…' : '이 기기를 입장 기기로 변경'}
        </button>
        {disabled ? <p className="t-xs muted">인터넷에 연결되면 변경할 수 있습니다.</p> : null}
      </div>
    );
  }

  const displayStale = stale || (frame ? qrFrameStale(frame.timeSeconds, nowMs) : false);
  const now = nowMs ? qrClockText(nowMs) : '--:--:--';
  if (!key || !frame || !matrix) {
    return (
      <div className={CARD} style={{ minHeight: 400 }} aria-busy="true">
        <p className="t-sm muted">입장 QR을 준비하고 있습니다…</p>
      </div>
    );
  }
  return (
    <div className="col items-center gap-3" style={{ alignSelf: 'stretch', minHeight: 400 }}>
      <QrPattern label={label} matrix={matrix} live={!displayStale} maxWidth={maxWidth} />
      <QrStatus stale={displayStale} now={now} />
      <p className="t-xs muted">
        입장 기기 키 <span className="mono">{key.keyId}</span>
      </p>
    </div>
  );
}
