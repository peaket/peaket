// SCR-032 확인 창에 보일 글(d5 §7.5). 보내는 일은 부르는 쪽이 send로 넘긴다.
import { DETERMINATION_LABELS } from './compliance';

export interface Confirmation {
  title: string;
  body: readonly string[];
  confirmLabel: string;
  isDanger?: boolean;
  /** 사유 칸의 이름. 없으면 사유를 묻지 않는다 */
  reasonLabel?: string;
  /** 됐으면 true. 창을 닫는다 */
  send(reason: string): Promise<boolean>;
}

type Send = Confirmation['send'];

export const takedownConfirmation = (agencyName: string, count: number, send: Send): Confirmation => ({
  title: '게시물 노출을 차단합니다',
  body: [`${agencyName}의 통보에 적힌 게시물 ${count}개를 서비스 전체에서 가립니다. 같은 내용의 새 게시물도 자동으로 숨깁니다.`, '되살리려면 통보가 정식으로 철회되어야 합니다. 누가 왜 차단했는지 감사 기록에 남깁니다.'],
  reasonLabel: '차단 사유(필수)',
  confirmLabel: '노출을 차단합니다',
  isDanger: true,
  send,
});

export const withdrawConfirmation = (agencyName: string, count: number, send: Send): Confirmation => ({
  title: '통보 철회로 노출을 되살립니다',
  body: [
    "통보가 정식으로 철회되었을 때만 씁니다. 이 통보로 가린 게시물과 같은 내용으로 자동 숨긴 글을 모두 다시 보이게 하고, 통보를 '철회'로 닫습니다.",
    `${agencyName}의 통보 · 되살릴 게시물 ${count}개와 같은 내용으로 자동 숨긴 글`,
    '조치·회신·제출 기록과 감사 로그에 남깁니다.',
  ],
  reasonLabel: '철회 사유(필수)',
  confirmLabel: '노출을 되살립니다',
  send,
});

export function rejectConfirmation(outcome: 'REVISE' | 'DECLINE', send: Send): Confirmation {
  if (outcome === 'REVISE') {
    return { title: '범위를 고쳐 다시 요청하게 합니다', body: ['접수 상태로 돌아가고, 요청한 분이 범위를 고쳐 다시 요청할 수 있습니다.'], reasonLabel: '돌려보내는 사유(필수)', confirmLabel: '다시 요청하게 합니다', send };
  }
  return { title: '이 요청에 자료를 제공하지 않습니다', body: ['제공하지 않음으로 끝나며 되돌릴 수 없습니다. 사유는 요청 기록에 남습니다.'], reasonLabel: '제공하지 않는 사유(필수)', confirmLabel: '제공하지 않습니다', isDanger: true, send };
}

export const determinationConfirmation = (outcome: string, reason: string, send: Send): Confirmation => ({
  title: '해당 판단을 기록합니다',
  body: [`판단: ${DETERMINATION_LABELS[outcome] ?? outcome}`, `근거: ${reason.trim()}`, '판단은 한 번만 기록하며 고칠 수 없습니다.'],
  confirmLabel: '이대로 기록합니다',
  send,
});

export const closureConfirmation = (send: Send): Confirmation => ({
  title: '보안 사고를 종결합니다',
  body: ['종결하면 신고·통지 기록을 더 적을 수 없고, 되돌릴 수 없습니다. SEV1 경보도 함께 풀립니다.'],
  confirmLabel: '종결합니다',
  send,
});

export const reviewCompletionConfirmation = (period: string, openCount: number, send: Send): Confirmation => ({
  title: `${period} 정기 점검을 완료합니다`,
  body: [openCount > 0 ? `아직 종결하지 않은 이상 건이 ${openCount}건 있습니다. 완료한 뒤에도 미조치로 남고, 이어서 종결할 수 있습니다.` : '이상 건을 모두 종결했습니다.', '완료 시각은 한 번만 기록합니다.'],
  confirmLabel: '점검을 완료합니다',
  send,
});
