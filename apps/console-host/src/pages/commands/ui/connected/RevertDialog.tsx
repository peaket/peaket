// 되돌리기 대화상자(openapi createOpsCommandReversion, 사유 필수). 명령 3·11은 재인증 뒤 다른 운영자의 승인을 기다리고, 명령 6은 재인증하면 바로 풀린다.
// 나머지는 재인증 없이 바로 되돌린다. 사유가 비면 확인 단추가 막힌다.
import { useState, type FormEvent } from 'react';
import { commandTitleOf } from '@/entities/command';
import { Overlay } from '@/shared/ui/Overlay';
import type { CommandDetail } from '../../model/command-actions';

export interface RevertDialogProps {
  detail: CommandDetail;
  busy?: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

const REASON_MAX = 2000;

interface RevertCopy {
  /** 상세의 되돌리기 단추 글 */
  button: string;
  title: string;
  body: string;
  go: string;
}

const COPIES: Record<string, RevertCopy> = {
  KILL_SWITCH: {
    button: '판매 재개 요청',
    title: '판매 재개를 요청합니다',
    body: '판매 재개는 2인 승인입니다. 다시 인증해 요청하면, 요청자가 아닌 운영자가 10분 안에 승인해야 판매가 다시 열립니다.',
    go: '다시 인증하고 요청',
  },
  AUTOMATION_STOP: {
    button: '자동화 재개 요청',
    title: '자동화를 다시 켜도록 요청합니다',
    body: '자동화 재개는 2인 승인입니다. 다시 인증해 요청하면, 요청자가 아닌 운영자가 10분 안에 승인해야 자동 조절이 다시 시작됩니다.',
    go: '다시 인증하고 요청',
  },
  ADMISSION_TARGET: { button: '자동 조절로 되돌리기', title: '자동 조절로 되돌립니다', body: '직접 정한 동시 예매 인원을 풀고 자동 조절로 돌아갑니다.', go: '되돌리기' },
  ADMISSION_PAUSE: { button: '지금 입장 재개', title: '입장을 다시 시작합니다', body: '대기 순번대로 다시 들이기 시작합니다.', go: '지금 재개' },
  BLOCK_ASN_IP: { button: '차단 해제', title: '대역 차단을 풉니다', body: '막아 둔 대역의 접속을 다시 받습니다.', go: '차단 해제' },
  BOT_LEVEL: { button: '직전 단계로', title: '봇 판정 강도를 직전 단계로 되돌립니다', body: '이 명령을 내기 전의 강도와 재평가 설정으로 돌아갑니다.', go: '되돌리기' },
  LOBBY_BANNER: { button: '공지 내리기', title: '대기실 공지를 내립니다', body: '대기 화면에서 이 공지를 바로 거둡니다.', go: '공지 내리기' },
  LOG_LEVEL: { button: '되돌리기', title: '로그 레벨을 되돌립니다', body: '30분을 기다리지 않고 평소 기록 수준으로 돌아갑니다.', go: '되돌리기' },
  FEATURE_OFF: { button: '되돌리기', title: '끈 기능을 다시 켭니다', body: '꺼 둔 기능이 팬 화면에 다시 나타납니다.', go: '다시 켜기' },
  PG_ASSIGN: { button: '되돌리기', title: '결제사 지정을 되돌립니다', body: '이 명령을 내기 전의 기본·대체 결제사로 돌아갑니다.', go: '되돌리기' },
};
const OTHER_COPY: RevertCopy = { button: '되돌리기', title: '명령을 되돌립니다', body: '이 명령을 내기 전으로 되돌립니다.', go: '되돌리기' };

/** 명령 6은 모드마다 푸는 일이 다르다 */
function degradedCopy(detail: Pick<CommandDetail, 'type' | 'params'>): RevertCopy {
  const isPgFallback = detail.params?.mode === 'PAYMENT_PG_FALLBACK';
  const body = isPgFallback ? '다시 인증하면 새 결제가 원래 결제사로 돌아갑니다.' : '다시 인증하면 줄여 둔 기능이 평소대로 돌아옵니다.';
  return { button: '전환 해제', title: `${commandTitleOf(detail)} 해제`, body, go: '다시 인증하고 해제' };
}

const copyOf = (detail: Pick<CommandDetail, 'type' | 'params'>): RevertCopy => (detail.type === 'DEGRADED_MODE' ? degradedCopy(detail) : (COPIES[detail.type ?? ''] ?? OTHER_COPY));
export const revertButtonLabel = (detail: Pick<CommandDetail, 'type' | 'params'>): string => copyOf(detail).button;

export function RevertDialog({ detail, busy = false, onConfirm, onClose }: RevertDialogProps) {
  const [reason, setReason] = useState('');
  const isReady = reason.trim() !== '' && !busy;
  const { title, body, go } = copyOf(detail);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (isReady) onConfirm(reason);
  };
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="revert-h" aria-describedby="revert-d" style={{ maxWidth: 480 }} onSubmit={submit}>
        <h2 className="dialog-title" id="revert-h">
          {title}
        </h2>
        <p className="t-sm" id="revert-d">
          {body}
        </p>
        <label className="field" htmlFor="revert-reason">
          <span className="label">사유(필수)</span>
          <textarea id="revert-reason" className="textarea" rows={3} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.currentTarget.value)} autoFocus />
          <span className="hint">사유는 감사 로그에 그대로 남습니다</span>
        </label>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button className="btn btn-primary" type="submit" disabled={!isReady}>
            {busy ? '보내는 중…' : go}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
