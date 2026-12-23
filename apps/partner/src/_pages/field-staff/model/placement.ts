// SCR-037 기기 배치가 거절된 까닭의 글(d5 §12 '기기 배치 403·422'). 답을 잃은 것과 412는 부르는 쪽이 먼저 가른다.
import { problemMessage, problemName } from '../../../shared/api/problem.ts';

export function placementRefusalText(e: unknown): string {
  switch (problemName(e)) {
    case 'other-partner-device':
      return '이 기기는 다른 파트너의 기기입니다.';
    case 'scanner-placement-reentry-not-allowed':
      return '재입장 불허 회차에서는 퇴장 모드를 쓸 수 없습니다. 방금 재입장을 허용했다면 몇 초 뒤 다시 눌러 주세요.';
    case 'scanner-device-inactive':
    case 'scanner-device-not-found':
      return '더는 쓰지 않는 기기라 배치할 수 없습니다. 목록을 새로 고쳐 주세요.';
    default:
      return problemMessage(e, '배치를 바꾸지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  }
}
