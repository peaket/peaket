// SCR-030 '자동 조절로 돌아갑니다' 확인(d5 §7.3 보조 대화상자, C-T9). 운영자가 정한 목표의 15분이 끝난 뒤, 확인해야 자동 조절이 다시 움직인다.
import { useState } from 'react';
import { EventName } from '@/features/event-picker';
import { useLiveHost } from '@/shared/model/live-host';
import { Overlay } from '@/shared/ui/Overlay';
import { endedTargetHoldOf } from '../model/applied-commands';
import type { CommandActions } from '../model/command-actions';
import type { CommandRow } from '../model/commands';
import { useNow } from '../model/use-now';
import type { CommandRunner } from '../model/use-command-runner';

/** 되돌리기에는 사유가 있어야 한다. 이 창에서는 까닭이 하나뿐이라 묻지 않는다 */
const RESUME_REASON = '정한 15분이 끝나 자동 조절로 돌립니다';

export interface TargetHoldEndPromptProps {
  rows: readonly CommandRow[];
  /** 지켜보는 회차 */
  eventId: string | null;
  /** 명령 1을 낼 수 없으면(열람자·휴대폰) null이고 묻지 않는다 */
  actions: CommandActions | null;
  runner: Pick<CommandRunner, 'busy' | 'run'>;
  /** 목표를 다시 정하는 작성 판을 연다 */
  onSetTarget(): void;
}

export function TargetHoldEndPrompt({ rows, eventId, actions, runner: { busy, run }, onSetTarget }: TargetHoldEndPromptProps) {
  /** 다른 까닭으로 멈춘 동안에는 묻지 않는다. 돌려도 자동 조절이 움직이지 않는다 */
  const isControlOk = useLiveHost((s) => s.control.kind === 'ok' && s.control.eventId === eventId);
  const isOn = actions !== null && eventId !== null && isControlOk;
  const nowMs = useNow(isOn);
  const [closedId, setClosedId] = useState<string | null>(null);
  const ended = isOn ? endedTargetHoldOf(rows, eventId, nowMs) : null;
  if (!ended || !actions || ended.commandId === closedId) return null;
  const close = () => setClosedId(ended.commandId);
  return (
    <Overlay onClose={busy ? undefined : close}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="hold-end-h" aria-describedby="hold-end-d" style={{ maxWidth: 480 }}>
        <h2 className="dialog-title" id="hold-end-h">
          자동 조절로 돌아갑니다
        </h2>
        <p className="t-sm fw-b">
          <EventName eventId={eventId!} />
        </p>
        <p className="t-sm" id="hold-end-d">
          직접 정한 동시 예매 인원의 15분이 끝났습니다. 확인하면 서버 상태에 맞춰 인원을 다시 저절로 늘리고 줄입니다. 확인하기 전에는 지금 인원에 머뭅니다.
        </p>
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" disabled={busy} onClick={close}>
            지금 인원 그대로 두기
          </button>
          <button
            className="btn btn-outline"
            type="button"
            disabled={busy}
            onClick={() => {
              close();
              onSetTarget();
            }}
          >
            인원 다시 정하기
          </button>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void run('revert', () => actions.revert({ commandId: ended.commandId, type: ended.type }, RESUME_REASON), close)}>
            {busy ? '보내는 중…' : '자동 조절로 돌리기'}
          </button>
        </div>
      </div>
    </Overlay>
  );
}
