// 명령 3(판매 일시정지, 1인 실행) 위험 확인 대화상자(d5 §7.3 '명령 3(1인 실행) 화면 글'). 사유와 확인 문구를 받는다.
// 실행을 누르면 부르는 쪽이 재인증(OPS_COMMAND) → 접수로 잇는다. 승인 대기 없이 바로 전달된다(ADR-0095).
import { useState, type FormEvent } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import type { CommandScope } from '../../model/command-form';

export interface KillSwitchConfirmProps {
  scope: CommandScope;
  /** 공연 이름. 읽지 못했으면 없다(이름을 몰라도 판매는 멈출 수 있어야 해서 확인 문구를 바꾼다) */
  eventTitle?: string | undefined;
  /** 공연 이름과 시각 */
  eventLabel?: string | undefined;
  /** 작성 칸에 먼저 적은 사유(있으면 채워 둔다) */
  initialReason?: string;
  busy?: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

const REASON_MAX = 2000;
const normalize = (text: string): string => text.normalize('NFC').replace(/\s+/g, ' ').trim();

/** 그대로 따라 적어야 하는 글: 회차면 공연 이름, 전체면 '전체 판매 중지' */
const phraseOf = (scope: CommandScope, eventTitle: string | undefined): string => (scope === 'PLATFORM' ? '전체 판매 중지' : eventTitle ? normalize(eventTitle) : '판매 일시정지');

export function KillSwitchConfirm({ scope, eventTitle, eventLabel, initialReason = '', busy = false, onConfirm, onClose }: KillSwitchConfirmProps) {
  const [reason, setReason] = useState(initialReason);
  const [typed, setTyped] = useState('');
  const phrase = phraseOf(scope, eventTitle);
  const isReady = reason.trim() !== '' && normalize(typed) === phrase && !busy;
  const target = scope === 'EVENT' ? `이 회차${eventLabel ? `(${eventLabel})` : ''}` : '전체 회차';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (isReady) onConfirm(reason);
  };
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <form className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="kill-h" aria-describedby="kill-d" style={{ maxWidth: 520 }} onSubmit={submit}>
        <h2 className="dialog-title" id="kill-h">
          판매 일시정지(킬스위치)를 실행합니다
        </h2>
        <div className="col t-sm" id="kill-d" style={{ gap: 6 }}>
          <p>{target}의 판매를 바로 멈춥니다. 새 좌석 선점과 결제 접수가 막히고 입장도 멈춥니다. 처리 중인 결제는 끝까지 처리하고, 대기 순서와 이미 선점한 좌석은 그대로 둡니다.</p>
          <p>재인증하면 바로 전파합니다. 실행하면 인시던트 선언 기준이 되고 사후 검토 보고서를 씁니다. 되돌리기(판매 재개)는 다른 운영자의 승인이 있어야 합니다.</p>
        </div>
        <label className="field" htmlFor="kill-reason">
          <span className="label">사유(필수)</span>
          <textarea id="kill-reason" className="textarea" rows={3} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.currentTarget.value)} autoFocus />
          <span className="hint">사유는 감사 로그와 사후 검토 보고서에 그대로 남습니다</span>
        </label>
        <label className="field" htmlFor="kill-phrase">
          <span className="label">확인 문구: 아래 글을 그대로 적어 주세요</span>
          <span className="cmd-phrase">{phrase}</span>
          <input id="kill-phrase" className="input" autoComplete="off" value={typed} onChange={(e) => setTyped(e.currentTarget.value)} />
        </label>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button className="btn btn-danger" type="submit" disabled={!isReady}>
            {busy ? '보내는 중…' : '다시 인증하고 실행'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
