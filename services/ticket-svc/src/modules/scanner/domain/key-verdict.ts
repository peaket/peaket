// 올라온 스캔 기록에 실린 키의 판정(offline-gate §7.1). 메모리·PostgreSQL 저장소가 함께 쓴다.
import type { ScanEventInput } from './scanner-gate.js';

/** revokedPass는 폐기된 뒤에 그 사실을 모르는 스캐너를 통과한 옛 QR이다 */
export interface KeyVerdict {
  readonly bad?: 'INVALID_QR' | 'KEY_REVOKED' | 'KEY_UNKNOWN';
  readonly revokedPass: boolean;
}
export const KEY_OK: KeyVerdict = { revokedPass: false };

/**
 * 종이로 바꾼 온라인 표(ADR-0708)의 종이를 찍은 기록. qrTimestamp가 그 종이의 발권 시각이다.
 * 다시 뽑기 전에 찍었으면 정상이다. 다시 뽑은 뒤 옛 종이를 찍었으면 폐기된 휴대폰 QR과 같게 본다
 */
export function judgeExchangedPaper(scan: Pick<ScanEventInput, 'scannedAtDevice' | 'qrTimestamp' | 'result'>, validFromMs: number): KeyVerdict {
  const isOldPaper = scan.qrTimestamp !== undefined && Date.parse(scan.qrTimestamp) < validFromMs;
  if (!isOldPaper || Date.parse(scan.scannedAtDevice) < validFromMs) return KEY_OK;
  return scan.result === 'PASS' ? { revokedPass: true } : { bad: 'KEY_REVOKED', revokedPass: false };
}
