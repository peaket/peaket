// 예외 통과(offline-gate §9.1, ADR-0521 결정 3): 기기 안 목록에서 좌석 표시로 티켓을 찾아 사유와 함께 통과로 기록한다.
// 권한은 부르는 화면(현장 책임자 세션)과 서버가 본다. 취소된 티켓은 고를 수 없다.
import type { PackageState, StoredTicket } from '../../../entities/event-package/index.ts';
import { CANCELLED_STATUSES, type JudgeOutcome } from './judge.ts';
import { recordScan, scanEventOf, type ScanRecordDeps } from './scan-flow.ts';

export const OVERRIDE_REASONS = [
  { code: 'OVERRIDE_CAMERA', label: '카메라 고장' },
  { code: 'OVERRIDE_PHONE_DEAD', label: '휴대폰 방전' },
  { code: 'OVERRIDE_KEY_UNKNOWN', label: '키 미반영' },
  { code: 'OVERRIDE_BOOTH_OFFLINE', label: '부스 통신 두절' },
  { code: 'OVERRIDE_OTHER', label: '기타' },
] as const;

/** 메모 글자 수 상한 */
export const OVERRIDE_NOTE_MAX = 100;
export const OVERRIDE_SEARCH_LIMIT = 10;

export interface OverrideTicket {
  ticketId: string;
  seatLabel: string;
  gateZone: string;
  /** 취소·환급·무효라 고를 수 없다 */
  blocked: boolean;
  /** 이 기기가 아는 입장 기록이 있다. 알린 뒤 고를 수 있다 */
  entered: boolean;
}

const searchable = (text: string): string => text.replace(/\s+/g, '').toLowerCase();

export function findOverrideTickets(state: PackageState, query: string, limit = OVERRIDE_SEARCH_LIMIT): OverrideTicket[] {
  const needle = searchable(query);
  if (needle === '') return [];
  const found: OverrideTicket[] = [];
  for (const ticket of state.tickets.values()) {
    if (found.length >= limit) break;
    if (!searchable(ticket.seatLabel).includes(needle)) continue;
    found.push({
      ticketId: ticket.ticketId,
      seatLabel: ticket.seatLabel,
      gateZone: ticket.gateZone,
      blocked: CANCELLED_STATUSES.has(ticket.status),
      entered: state.entries.has(ticket.ticketId),
    });
  }
  return found;
}

export interface OverrideInput {
  ticketId: string;
  reason: string;
  note?: string;
}

/** 던지지 않는다. 취소·모르는 티켓이거나 큐에 쓰지 못하면 recorded 거짓이고 통과로 보이지 않는다 */
export async function runOverride(
  d: OverrideInput & ScanRecordDeps & { id?: () => string },
): Promise<{ recorded: true; outcome: JudgeOutcome; state: PackageState } | { recorded: false }> {
  const ticket: StoredTicket | undefined = d.state.tickets.get(d.ticketId);
  if (!ticket || CANCELLED_STATUSES.has(ticket.status)) return { recorded: false };
  const outcome = { result: 'PASS', direction: d.state.placement.mode, ticketId: ticket.ticketId, seatLabel: ticket.seatLabel, ...(ticket.invitation ? { invitation: true as const } : {}) } as const;
  const note = d.note?.slice(0, OVERRIDE_NOTE_MAX);
  const written = await recordScan(d, {
    ...(d.id ? { id: d.id } : {}),
    body: (id, deviceSeq) => ({
      ...scanEventOf({ id, outcome, state: d.state, deviceSeq, scannerSessionId: d.scannerSessionId, nowMs: d.nowMs, clockOffsetMs: d.clockOffsetMs }),
      method: 'OVERRIDE',
      reason: d.reason,
      ...(note ? { overrideNote: note } : {}),
    }),
    entered: { ticketId: ticket.ticketId, direction: outcome.direction },
  });
  return written.recorded ? { recorded: true, outcome, state: written.state } : { recorded: false };
}
