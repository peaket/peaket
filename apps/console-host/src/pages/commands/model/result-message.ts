// 명령 요청의 답 → 알림 글. 같은 ACKED라도 무엇을 눌렀는지에 따라 일어난 일이 다르다(재개 반려, 연장).
import { kstDateTime } from '@/shared/lib/kst';
import type { CommandDetail } from './command-actions';

export type CommandAct = 'submit' | 'approve' | 'reject' | 'retry' | 'revert' | 'extend';

export function resultMessage(act: CommandAct, command: CommandDetail): string {
  const { state } = command;
  // 접수는 됐지만 보내다 실패한 명령도 201로 온다
  if (state === 'FAILED') return '받는 서버에 전하지 못했습니다. 까닭을 확인하고 다시 시도해 주세요.';
  if (act === 'extend') return `대기열 들여보내기 멈춤을 연장했습니다. ${kstDateTime(command.expiresAt)}에 자동으로 다시 들여보냅니다.`;
  if (act === 'reject') return state === 'REJECTED' ? '반려했습니다.' : '재개 요청을 반려했습니다. 명령은 그대로 걸려 있습니다.';
  switch (state) {
    case 'PENDING_APPROVAL':
      return '승인을 요청했습니다. 요청자가 아닌 운영자가 10분 안에 승인해야 실행됩니다.';
    case 'REVERT_PENDING':
      return '재개 승인을 요청했습니다. 요청자가 아닌 운영자가 승인하면 되돌립니다.';
    case 'REVERTED':
      return '되돌렸습니다.';
    case 'SUCCEEDED':
      return '실행을 마쳤습니다.';
    default:
      return '보냈습니다. 받는 서버들이 적용을 알릴 때까지 상세에서 확인해 주세요.';
  }
}
