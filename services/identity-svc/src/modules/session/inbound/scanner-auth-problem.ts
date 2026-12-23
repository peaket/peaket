// 스캐너 로그인 경로가 기대는 승인 저장소·기기 원장에 잠깐 닿지 못한 것을 503으로 옮긴다(identity §6.1).
// 500으로 나가면 앱이 승인 기다리기를 그만두고, 503이면 같은 코드로 계속 묻는다.
import { scannerAuthUnavailable } from '@peaket/platform';
import { DeviceAuthorizationUnavailable, ScannerRegistryUnavailable } from '../domain/ports.js';

/** 잠깐의 장애면 503을 던지고, 아니면 받은 오류를 그대로 던진다 */
export function rethrowScannerAuth(e: unknown): never {
  if (e instanceof DeviceAuthorizationUnavailable || e instanceof ScannerRegistryUnavailable) throw scannerAuthUnavailable(e);
  throw e;
}
