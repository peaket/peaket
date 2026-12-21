// 계정 입장 기기 클라이언트 흐름(자동 등록·활성 전환·삭제). 브라우저 키는 entities/admission-device가 보관한다.
// - 마이티켓을 열면 이 브라우저 키로 POST /v1/admission-devices: 첫 기기는 활성, 이미 활성이 있으면 예비 기기로 등록된다.
// - 상한(3대)이면 phase 'limit'과 등록 기기 목록을 돌려주며, 화면이 삭제할 기기를 골라 replaceDeviceId로 다시 등록한다.
// - 오프라인에서 이미 확인한 키가 있으면 캐시된 활성 여부로 QR 표시를 이어 간다(아직 등록 안 된 새 기기는 온라인에서 등록).
import {
  browserDeviceSignals,
  cachedDeviceOf,
  CLIENT_DEVICE_ID_PATTERN,
  currentDeviceOf,
  deleteAdmissionDeviceKey,
  deviceLabelOfSignals,
  generateAdmissionDeviceKey,
  loadAdmissionDeviceKey,
  newClientDeviceId,
  normalizeDeviceName,
  platformOfSignals,
  readClientDeviceId,
  saveAdmissionDeviceKey,
  saveClientDeviceId,
  type AdmissionDeviceKey,
  type AdmissionDeviceLiveState,
  type AdmissionDevicePlatform,
  type AdmissionDeviceView,
} from '../../entities/admission-device/index.ts';
import { activateAdmissionDevice, listAdmissionDevices, registerAdmissionDevice, removeAdmissionDevice, type AdmissionDeviceApiOptions } from './api.ts';
import { admissionDeviceCapability, type AdmissionDeviceCapability } from './capability.ts';
import { ORIGINS } from '../../shared/config/origins.ts';

type CapabilitySource = () => Promise<AdmissionDeviceCapability>;

export interface EnsureOptions extends AdmissionDeviceApiOptions {
  offline?: boolean;
  /** 기기 이름·플랫폼을 시험이 바꿀 수 있다(기본은 브라우저 신호에서 만든다) */
  name?: string;
  platform?: AdmissionDevicePlatform;
  /** 시험이 고정할 브라우저 프로필 식별자. 없으면 localStorage에 영구 보관한다 */
  clientDeviceId?: string;
  /** 기능 자가 점검을 시험이 바꾼다(기본은 페이지당 한 번 캐시한 점검) */
  capability?: CapabilitySource;
}

function unsupportedState(cap: Extract<AdmissionDeviceCapability, { ok: false }>): AdmissionDeviceLiveState {
  return {
    phase: 'unsupported',
    active: false,
    unsupported: { reason: cap.reason, canOpenInApp: cap.reason === 'in-app' },
  };
}

async function supportGate(o: { capability?: CapabilitySource }): Promise<AdmissionDeviceLiveState | null> {
  const cap = await (o.capability ?? admissionDeviceCapability)().catch((): AdmissionDeviceCapability => ({ ok: false, reason: 'unsupported-browser' }));
  return cap.ok ? null : unsupportedState(cap);
}

let persistRequested = false;
function requestPersist(): void {
  if (persistRequested) return;
  persistRequested = true;
  try {
    if (typeof navigator === 'undefined') return;
    const storage = (navigator as Navigator & { storage?: { persist?: () => Promise<boolean> } }).storage;
    const p = storage?.persist?.();
    if (p && typeof p.catch === 'function') void p.catch(() => false);
  } catch {
    /* 저장소 영구 보관 요청은 best-effort다 */
  }
}

export type AdmissionDeviceListAnswer =
  | { kind: 'ok'; items: readonly AdmissionDeviceView[] }
  | { kind: 'login' }
  | { kind: 'error'; text: string };

function offlineNow(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function errorText(r: { reason?: string; status?: number }): string {
  if (r.reason === 'network') return '인터넷 연결을 확인한 뒤 다시 시도해 주세요';
  if (r.reason === 'bad-response') return '서버 응답을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  return '입장 기기 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}

async function keyOrCreate(): Promise<AdmissionDeviceKey> {
  const existing = await loadAdmissionDeviceKey();
  if (existing) return existing;
  const created = await generateAdmissionDeviceKey();
  await saveAdmissionDeviceKey(created);
  return created;
}

/**
 * 브라우저 프로필의 영구 기기 식별자. localStorage에 없으면 만들고, IndexedDB 키에 남아 있으면 그것을 쓴다.
 * 새로고침·저장소 정리로 키가 새로 만들어져도 서버가 이 식별자로 같은 기기 행을 갱신한다.
 */
function resolveClientDeviceId(key: AdmissionDeviceKey, explicit?: string): string {
  const chosen = explicit && CLIENT_DEVICE_ID_PATTERN.test(explicit) ? explicit : readClientDeviceId() ?? key.clientDeviceId ?? newClientDeviceId();
  saveClientDeviceId(chosen);
  return chosen;
}

function descriptorOf(o: EnsureOptions): { name: string; platform: AdmissionDevicePlatform } {
  const signals = browserDeviceSignals() ?? { userAgent: '' };
  const platform = o.platform ?? platformOfSignals(signals);
  const name = normalizeDeviceName(o.name ?? deviceLabelOfSignals(signals), platform);
  return { name, platform };
}

function cacheKey(key: AdmissionDeviceKey, device: AdmissionDeviceView): AdmissionDeviceKey {
  const next: AdmissionDeviceKey = {
    ...key,
    deviceId: device.deviceId,
    active: device.active,
    name: device.name,
    platform: device.platform,
    lastUsedAt: device.lastUsedAt,
  };
  return next;
}

function readyState(key: AdmissionDeviceKey, device: AdmissionDeviceView, notice?: { frozenTicketCount?: number }): AdmissionDeviceLiveState {
  const frozen = notice?.frozenTicketCount ?? 0;
  return {
    phase: 'ready',
    key,
    device,
    active: device.active,
    ...(frozen > 0 ? { warning: `입장이 시작된 티켓 ${frozen}장은 기존에 등록된 기기에서만 QR이 열립니다. 다른 기기로 옮기려면 현장 부스에서 다시 받아 주세요.` } : {}),
  };
}

function offlineState(key: AdmissionDeviceKey | undefined): AdmissionDeviceLiveState {
  if (!key) return { phase: 'offline', active: false };
  const device = cachedDeviceOf(key);
  return { phase: 'offline', key, ...(device ? { device, active: device.active } : { active: false }) };
}

/** 마이티켓을 열 때 이 브라우저를 계정 입장 기기로 자동 등록(또는 기존 기기 확인)한다 */
export async function ensureAdmissionDevice(o: EnsureOptions = {}): Promise<AdmissionDeviceLiveState> {
  const blocked = await supportGate(o);
  if (blocked) return blocked;
  const origin = o.origin ?? ORIGINS.api;
  const loaded = await keyOrCreate().catch((): undefined => undefined);
  if (!loaded) return { phase: 'error', error: '이 브라우저에서는 기기 키를 만들 수 없습니다' };
  const clientDeviceId = resolveClientDeviceId(loaded, o.clientDeviceId);
  const key = loaded.clientDeviceId === clientDeviceId ? loaded : { ...loaded, clientDeviceId };
  if (key !== loaded) await saveAdmissionDeviceKey(key);
  if (o.offline === true || offlineNow() || origin === '') return offlineState(key);
  const desc = descriptorOf(o);
  const r = await registerAdmissionDevice({ publicKeyJwk: key.publicKeyJwk, name: desc.name, platform: desc.platform, clientDeviceId }, o);
  if (r.kind === 'ok') {
    const next = cacheKey(key, r.data.device);
    await saveAdmissionDeviceKey(next);
    requestPersist();
    return readyState(next, r.data.device, { frozenTicketCount: r.data.frozenTicketCount });
  }
  if (r.kind === 'limit') {
    const list = await listAdmissionDevices(o);
    if (list.kind === 'ok') return { phase: 'limit', key, devices: list.data.items, active: false };
    if (list.kind === 'login') return { phase: 'login', key };
    return { phase: 'error', key, error: '등록된 입장 기기 목록을 불러오지 못했습니다' };
  }
  if (r.kind === 'login') return { phase: 'login', key };
  // 오프라인·게이트웨이 경로 누락·서버 장애일 때는 이미 확인한 키가 있으면 캐시된 활성 상태로 QR을 이어 간다.
  // 새로고침으로 오프라인 화면을 열어도 QR이 오류 카드로 바뀌지 않는다.
  if (r.kind === 'error' && r.reason === 'network') return offlineState(key);
  if (cachedDeviceOf(key) && (r.kind === 'not-found' || r.kind === 'error')) return offlineState(key);
  return { phase: 'error', key, error: errorText(r.kind === 'error' ? r : {}) };
}

/** 상한에 닿았을 때 기존 기기를 고른 뒤, 그 기기를 지우고 이 브라우저를 새 기기로 등록한다 */
export async function registerCurrentDeviceReplacing(key: AdmissionDeviceKey, replaceDeviceId: string, o: EnsureOptions = {}): Promise<AdmissionDeviceLiveState> {
  const blocked = await supportGate(o);
  if (blocked) return blocked;
  const desc = descriptorOf(o);
  const clientDeviceId = resolveClientDeviceId(key, o.clientDeviceId);
  const r = await registerAdmissionDevice({ publicKeyJwk: key.publicKeyJwk, name: key.name ?? desc.name, platform: key.platform ?? desc.platform, clientDeviceId, replaceDeviceId }, o);
  if (r.kind === 'ok') {
    const next = cacheKey({ ...key, clientDeviceId }, r.data.device);
    await saveAdmissionDeviceKey(next);
    requestPersist();
    return readyState(next, r.data.device, { frozenTicketCount: r.data.frozenTicketCount });
  }
  if (r.kind === 'login') return { phase: 'login', key };
  if (r.kind === 'limit') return { phase: 'limit', key, active: false };
  if (cachedDeviceOf(key) && (r.kind === 'not-found' || (r.kind === 'error' && (r.reason === 'network' || r.reason === 'bad-response' || r.reason === 'server')))) return offlineState(key);
  return { phase: 'error', key, error: errorText(r.kind === 'error' ? r : {}) };
}

/** 이 브라우저(예비 기기)를 활성 입장 기기로 바꾼다. 이미 활성이면 서버가 티켓 연결만 맞춘다 */
export async function activateCurrentDevice(key: AdmissionDeviceKey, o: AdmissionDeviceApiOptions & { capability?: CapabilitySource } = {}): Promise<AdmissionDeviceLiveState> {
  const blocked = await supportGate(o);
  if (blocked) return blocked;
  if (!key.deviceId) return { phase: 'error', key, error: '등록된 입장 기기를 찾지 못했습니다. 마이티켓을 다시 열어 주세요' };
  const r = await activateAdmissionDevice(key.deviceId, o);
  if (r.kind === 'ok') {
    const next = cacheKey(key, r.data.device);
    await saveAdmissionDeviceKey(next);
    return readyState(next, r.data.device, { frozenTicketCount: r.data.frozenTicketCount });
  }
  if (r.kind === 'login') return { phase: 'login', key };
  if (r.kind === 'not-found') {
    const retried = await ensureAdmissionDevice(o);
    return retried;
  }
  if (cachedDeviceOf(key) && r.kind === 'error' && (r.reason === 'network' || r.reason === 'bad-response')) return offlineState(key);
  return { phase: 'error', key, error: errorText(r.kind === 'error' ? r : {}) };
}

/** 입장 기기 목록을 읽는다(마이페이지 관리·상한 모달) */
export async function listAccountAdmissionDevices(o: AdmissionDeviceApiOptions = {}): Promise<AdmissionDeviceListAnswer> {
  const r = await listAdmissionDevices(o);
  if (r.kind === 'ok') return { kind: 'ok', items: r.data.items };
  if (r.kind === 'login') return { kind: 'login' };
  return { kind: 'error', text: errorText(r.kind === 'error' ? r : {}) };
}

/** 마이페이지에서 기기를 활성으로 바꾼다 */
export async function activateAccountDevice(deviceId: string, o: AdmissionDeviceApiOptions = {}): Promise<{ kind: 'ok'; device: AdmissionDeviceView; frozenTicketCount: number } | { kind: 'login' } | { kind: 'error'; text: string }> {
  const r = await activateAdmissionDevice(deviceId, o);
  if (r.kind === 'ok') return { kind: 'ok', device: r.data.device, frozenTicketCount: r.data.frozenTicketCount };
  if (r.kind === 'login') return { kind: 'login' };
  return { kind: 'error', text: errorText(r.kind === 'error' ? r : {}) };
}

/** 마이페이지에서 기기를 지우고, 지금 브라우저의 기기였으면 로컬 키도 지운다 */
export async function removeAccountDevice(deviceId: string, o: AdmissionDeviceApiOptions = {}): Promise<{ kind: 'ok'; activeDevice: AdmissionDeviceView | null; revokedTicketCount: number; removedCurrent: boolean } | { kind: 'login' } | { kind: 'error'; text: string }> {
  const key = await loadAdmissionDeviceKey();
  const r = await removeAdmissionDevice(deviceId, o);
  if (r.kind === 'ok') {
    const removedCurrent = key?.deviceId === deviceId;
    if (removedCurrent) await deleteAdmissionDeviceKey();
    return { kind: 'ok', activeDevice: r.data.activeDevice, revokedTicketCount: r.data.revokedTicketCount, removedCurrent };
  }
  if (r.kind === 'login') return { kind: 'login' };
  return { kind: 'error', text: errorText(r.kind === 'error' ? r : {}) };
}

/** 현재 브라우저 키와 같은 기기 행(마이페이지 목록에서 '이 기기' 표시) */
export async function currentKeyId(): Promise<string | undefined> {
  return (await loadAdmissionDeviceKey())?.keyId;
}

export async function currentDeviceFromList(items: readonly AdmissionDeviceView[]): Promise<AdmissionDeviceView | undefined> {
  return currentDeviceOf(items, await currentKeyId());
}

/** 이 기기 등록을 로컬에서 지운다(서버 삭제 성공 뒤. 다음 마이티켓 열기에서 새 키로 등록된다) */
export async function forgetLocalAdmissionDevice(): Promise<void> {
  await deleteAdmissionDeviceKey();
}

/** 공용 기기 설정이 켜져 있을 때 로그아웃 직전에 이 기기의 서버 등록과 로컬 키를 해제한다 */
export async function removeCurrentDeviceForLogout(o: AdmissionDeviceApiOptions = {}): Promise<boolean> {
  const key = await loadAdmissionDeviceKey();
  if (!key?.deviceId) return false;
  const r = await removeAdmissionDevice(key.deviceId, o);
  if (r.kind !== 'ok') return false;
  await deleteAdmissionDeviceKey();
  return true;
}

export { ORIGINS };
