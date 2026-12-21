// 입장 기기 등록 기능 자가 점검. 지원 브라우저 판정과 별개로 실제 WebCrypto P-256 서명·추출 불가 키의 IndexedDB 저장·재조회를 확인한다.
// 서버에 기기 행을 만들기 전에 이 점검이 끝나야 하며, 실패 사유는 화면이 지원 안내 모달의 문구를 고르는 데 쓴다.
import { probeAdmissionDeviceKeyStorage } from '../../entities/admission-device/index.ts';
import type { AdmissionDeviceUnsupportedReason } from '../../entities/admission-device/model.ts';
import { browserSupportOf } from './support.ts';

export type AdmissionDeviceCapability = { ok: true } | { ok: false; reason: AdmissionDeviceUnsupportedReason };

export interface AdmissionDeviceCapabilityDeps {
  /** 브라우저 환경인가(기본: window 있음). 시험은 문서화된 가짜 환경을 넣는다 */
  isBrowser?: boolean;
  userAgent?: string | null;
  secureContext?: boolean;
  subtle?: SubtleCrypto | null;
  indexedDB?: IDBFactory | null;
  cryptoProbe?: (subtle: SubtleCrypto) => Promise<boolean>;
  storageProbe?: (subtle: SubtleCrypto, indexedDB: IDBFactory) => Promise<{ ok: true } | { ok: false; reason: 'storage-unavailable' | 'key-not-persisted' }>;
}

export async function probeAdmissionDeviceCrypto(subtle: SubtleCrypto): Promise<boolean> {
  try {
    const pair = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])) as CryptoKeyPair;
    if (pair.privateKey.extractable !== false) return false;
    const data = new TextEncoder().encode('PEAKET-admission-device-probe');
    const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, data);
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, sig, data);
  } catch {
    return false;
  }
}

export async function checkAdmissionDeviceCapability(d: AdmissionDeviceCapabilityDeps = {}): Promise<AdmissionDeviceCapability> {
  const isBrowser = d.isBrowser ?? typeof window !== 'undefined';
  if (isBrowser) {
    const ua = d.userAgent !== undefined ? d.userAgent : typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const support = browserSupportOf(ua);
    if (!support.ok) return { ok: false, reason: support.reason };
    const secure = d.secureContext ?? (typeof window !== 'undefined' && window.isSecureContext === true);
    if (!secure) return { ok: false, reason: 'insecure-context' };
  }
  const subtle = d.subtle !== undefined ? d.subtle : typeof crypto !== 'undefined' && crypto.subtle ? crypto.subtle : null;
  if (!subtle) return { ok: false, reason: 'no-webcrypto' };
  const idb = d.indexedDB !== undefined ? d.indexedDB : typeof indexedDB !== 'undefined' ? indexedDB : null;
  if (!idb) return { ok: false, reason: 'no-indexeddb' };

  const cryptoProbe = d.cryptoProbe ?? probeAdmissionDeviceCrypto;
  const cryptoOk = await cryptoProbe(subtle).catch(() => false);
  if (!cryptoOk) return { ok: false, reason: 'no-webcrypto' };

  const storageProbe = d.storageProbe ?? probeAdmissionDeviceKeyStorage;
  const stored = await storageProbe(subtle, idb).catch((): { ok: false; reason: 'storage-unavailable' } => ({ ok: false, reason: 'storage-unavailable' }));
  if (!stored.ok) return { ok: false, reason: stored.reason };
  return { ok: true };
}

let cached: Promise<AdmissionDeviceCapability> | null = null;

/** 같은 화면에서 한 번만 점검한다(실패 결과도 같은 화면에서는 재사용한다. 새로 열면 다시 본다) */
export function admissionDeviceCapability(): Promise<AdmissionDeviceCapability> {
  cached ??= checkAdmissionDeviceCapability();
  return cached;
}
