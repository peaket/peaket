// SCR-036 기기 승인 로그인의 실제 흐름(offline-gate §6.1, RFC 8628, GAT-220).
// 기기 키(DPoP)를 준비하고, 확인 코드를 받아 화면에 띄우고, 승인되면 스태프 세션을 만료 시각·사람과 함께 저장한다.
// 거부되거나 만료되면 새 코드를 받는다. 한도(429)·폐기 기기·연결 오류는 그 상태로 멈추고 restart로 다시 시작한다.
import { useCallback, useEffect, useState } from 'react';
import { DeviceLoginError, pollDeviceToken, qrDataUrlOf, startDeviceAuthorization, type DeviceAuthorization, type ScannerTokenGrant } from '../../../shared/api/device-login';
import type { DpopKey } from '../../../shared/api/dpop';
import { ensureDeviceKey } from '../../../shared/api/key-store';
import { SCANNER_API_ORIGIN } from '../../../shared/api/config';
import type { ScannerStaff } from '../../../shared/api/staff';
import { liveRuntime } from '../../../widgets/live-session';

/** 거부 뒤 새 코드를 받기까지. 거부가 되풀이돼도 요청이 몰리지 않게 한다 */
const AFTER_REJECT_MS = 1_000;

export interface DeviceLoginView {
  phase: 'starting' | 'waiting' | 'approved' | 'limited' | 'revoked' | 'error';
  /** 지금 코드가 앞 코드를 대신한 까닭 */
  notice?: 'renewed' | 'rejected';
  code?: string;
  verificationUri?: string;
  /** 실제 QR 그림(data URL) */
  qrDataUrl?: string;
  expiresAtMs?: number;
  /** 승인한 세션의 사람. 옛 서버면 없다 */
  staff?: ScannerStaff;
  /** 한도 초과: 이 시각부터 다시 받을 수 있다. 서버가 알려 주지 않으면 없다 */
  retryAtMs?: number;
  /** 폐기가 아니라 등록된 적이 없는 기기다 */
  unregistered?: boolean;
  error?: string;
}

export interface DeviceLogin {
  view: DeviceLoginView;
  /** 새 확인 코드부터 다시 시작한다 */
  restart(): void;
  /** 방금 승인한 세션을 지우고 새 확인 코드를 띄운다 */
  logout(): void;
}

export function useDeviceLogin(): DeviceLogin {
  const [view, setView] = useState<DeviceLoginView>({ phase: 'starting' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // 실행마다 자기 멈춤 신호를 갖는다. 함께 쓰면 앞 실행의 폴링이 살아남아 다음 흐름의 화면을 덮어쓴다
    let active = true;
    const show = (next: DeviceLoginView) => {
      if (active) setView(next);
    };
    show({ phase: 'starting' });
    runLogin({ show, isActive: () => active }).catch((error: unknown) => show(failureView(error)));
    return () => {
      active = false;
    };
  }, [attempt]);

  const restart = useCallback(() => setAttempt((n) => n + 1), []);
  const logout = useCallback(() => {
    void liveRuntime.signOut().then(restart);
  }, [restart]);
  return { view, restart, logout };
}

interface Flow {
  show(view: DeviceLoginView): void;
  isActive(): boolean;
}

/** 승인될 때까지 확인 코드를 바꿔 가며 기다린다. 멈춰야 하는 답이면 던진다 */
async function runLogin(flow: Flow): Promise<void> {
  const key = await ensureDeviceKey();
  let notice: DeviceLoginView['notice'];
  while (flow.isActive()) {
    const auth = await startDeviceAuthorization({ origin: SCANNER_API_ORIGIN, key });
    const expiresAtMs = Date.now() + auth.expiresIn * 1_000;
    // QR 그리기는 승인 화면에서만 필요하므로 동적 import로 초기 번들에서 뺀다
    const qrDataUrl = await qrDataUrlOf(auth.verificationUriComplete);
    flow.show({ phase: 'waiting', code: auth.userCode, verificationUri: auth.verificationUriComplete, expiresAtMs, ...(qrDataUrl ? { qrDataUrl } : {}), ...(notice ? { notice } : {}) });
    const grant = await waitForApproval(flow, key, auth, expiresAtMs);
    if (!flow.isActive()) return;
    if (typeof grant === 'object') {
      const { accessToken, expiresIn, staff } = grant;
      await liveRuntime.signIn({ token: accessToken, expiresAtMs: Date.now() + expiresIn * 1_000, ...(staff ? { staff } : {}) });
      flow.show({ phase: 'approved', ...(staff ? { staff } : {}) });
      return;
    }
    notice = grant;
    if (grant === 'rejected') {
      flow.show({ phase: 'starting', notice });
      await wait(AFTER_REJECT_MS);
    }
  }
}

/** 코드 하나를 폴링한다. 거부·만료면 그 까닭을 준다 */
async function waitForApproval(flow: Flow, key: DpopKey, auth: DeviceAuthorization, expiresAtMs: number): Promise<ScannerTokenGrant | 'renewed' | 'rejected'> {
  let intervalMs = Math.max(1, auth.interval) * 1_000;
  for (;;) {
    await wait(intervalMs);
    if (!flow.isActive() || Date.now() >= expiresAtMs) return 'renewed';
    try {
      return await pollDeviceToken({ origin: SCANNER_API_ORIGIN, key, deviceCode: auth.deviceCode });
    } catch (error) {
      // 잠깐 끊긴 연결로는 띄운 코드를 버리지 않는다. 코드가 만료될 때까지 이어서 묻는다
      if (!(error instanceof DeviceLoginError) || error.code === 'unavailable') continue;
      if (error.code === 'access_denied') return 'rejected';
      if (error.code === 'expired_token') return 'renewed';
      if (error.code === 'slow_down') intervalMs = Math.max(intervalMs + 5_000, (error.intervalSec ?? 0) * 1_000);
      else if (error.code !== 'authorization_pending') throw error;
    }
  }
}

function failureView(error: unknown): DeviceLoginView {
  if (!(error instanceof DeviceLoginError)) return { phase: 'error' };
  if (error.code === 'rate_limited') return { phase: 'limited', ...(error.retryAfterSec !== undefined ? { retryAtMs: Date.now() + error.retryAfterSec * 1_000 } : {}) };
  if (error.code === 'device_revoked' || error.code === 'device_unregistered') return { phase: 'revoked', unregistered: error.code === 'device_unregistered' };
  return { phase: 'error', error: error.message };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
