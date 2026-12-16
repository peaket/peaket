// C-T7 ③: ack 시간 초과로 FAILED가 된 명령을 비상 런북 CLI 한 줄로 채운다(F-02-7, 계획 6.7).
// 런북 사유는 200자까지라 명령 사유(2,000자)가 넘으면 한 줄을 만들지 않는다.
import type { Command } from './command.js';

const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;
const MAX_REASON = 200;

const quote = (s: string): string => `"${s.replace(/[\\`"$]/g, (m) => `\\${m}`)}"`;

/** 실패(FAILED)한 명령을 비상 런북 CLI 한 줄로 바꾼다. 사유가 비었거나 200자를 넘거나 제어 문자가 있을 때, 회차 하나로 정해지지 않을 때, 아래 세 유형이 아닐 때는 undefined다 */
export function runbookCommandLine(c: Pick<Command, 'state' | 'type' | 'commandId' | 'reason' | 'eventId' | 'params'>): string | undefined {
  if (c.state !== 'FAILED') return undefined;
  if (c.reason.length === 0 || c.reason.length > MAX_REASON || CONTROL.test(c.reason)) return undefined;
  const commandId = c.commandId;
  const out = `--out runbook-${commandId}.json`;
  switch (c.type) {
    case 'KILL_SWITCH': {
      // PLATFORM만 전체 한 줄이다. scope: EVENT인데 회차가 여럿(eventId 없음)이면 한 줄로 담을 수 없어 만들지 않는다
      if (c.params.scope === 'PLATFORM') return `peaket-runbook draft sale-pause --scope platform --reason ${quote(c.reason)} --command-id ${commandId} ${out}`;
      if (c.eventId === undefined) return undefined;
      return `peaket-runbook draft sale-pause --event ${c.eventId} --reason ${quote(c.reason)} --command-id ${commandId} ${out}`;
    }
    case 'ADMISSION_PAUSE': {
      if (c.eventId === undefined) return undefined;
      // 만료는 명령 2의 기본과 같은 10분(600초)이다
      return `peaket-runbook draft admission-pause --event ${c.eventId} --reason ${quote(c.reason)} --param expiresInSec=600 --command-id ${commandId} ${out}`;
    }
    case 'AUTOMATION_STOP':
      return `peaket-runbook draft automation-stop --scope platform --reason ${quote(c.reason)} --command-id ${commandId} ${out}`;
    default:
      return undefined;
  }
}
