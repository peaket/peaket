// SCR-030 명령 목록·상세 다시 읽기(F-03-4 T11, ADR-0100).
// - 호스트가 연 늘 여는 흐름의 command 사건은 다시 읽기 방아쇠로만 쓴다(본문에 updatedAt·delivery가 없고, 명령 확인의 정본은 REST 상세).
//   고른 명령이면 상세를, 그 밖이면 목록을 REST로 다시 읽는다. reset이면 목록과 고른 상세를 다시 읽는다.
// - ack가 쌓이는 동안(DISPATCHED)은 상태가 바뀌지 않아 사건이 오지 않는다(감독 결정 2026-11-23: 그 동안의 사건은 동결).
//   그래서 DISPATCHED 상세를 읽으면 3초마다 다시 읽어 덮어 그리고, 끝 상태를 읽으면 멈춘다. 주기 폴링은 이것뿐이다.
//   설정형 명령은 곧장 ACKED이고 적용 확인(APPLY_CHECK)이 그 뒤에 움직이므로, 적용 확인이 아직 움직이는 동안도 같은 3초로 다시 읽는다(F-02-5 잔여 2026-12-03 [가정] 4).
// - viewer는 목록만 본다(openapi getOpsCommand는 operator·commander만).
// - 목록 필터(state·type)는 서버에 싣는다(F-07-4 T2): 처음엔 목록 주소에서 읽은 값을, 화면에서 필터를 바꾸면 그 값을 쓴다.
import type { ListOpsCommandsStateItem, ListOpsCommandsType } from '@peaket/api-client/model';
import { ensureConsoleApi } from '@/shared/api';
import { onLive } from '@/shared/api/live';
import type { CommandStateValue } from '@/entities/command';
import { mapCommandList, type CommandPage } from './commands';
import type { CommandDetail } from './command-actions';
import type { ConsoleRole } from './command-form';
import { applyCheckMoving, type CardDelivery } from './card-state';

/** DISPATCHED 상세를 다시 읽는 간격: 전파 지연 기준 3초(docs/features/control-tower.md §4 T10)와 같다 */
export const DETAIL_REREAD_MS = 3_000;

/** 이 상태의 상세는 ack가 더 쌓일 수 있어 다시 읽는다 */
const MOVING = new Set(['APPROVED', 'DISPATCHED']);

/** 목록 조회에 실을 서버 필터. 빈 값이면 거르지 않는다 */
export interface CommandListFilters {
  /** 계약은 쉼표로 여럿을 받는다(state=PENDING_APPROVAL,REVERT_PENDING) */
  state?: readonly CommandStateValue[];
  /** 계약은 한 값만 받는다(openapi listOpsCommands). 주소의 쉼표 목록은 화면이 한 값일 때만 싣는다 */
  type?: string;
}

export interface CommandSync {
  select(commandId: string | null): void;
  /** 목록과 고른 상세를 지금 다시 읽는다(사람이 누른 새로 고침·요청 뒤) */
  refresh(): void;
  /** 목록 필터를 바꾸고 목록을 다시 읽는다(화면의 상태·유형 선택) */
  setFilters(filters: CommandListFilters): void;
  /** 목록의 다음 쪽을 읽는다. 읽는 사이 거르기가 바뀌었거나 멈췄으면 null */
  more(cursor: string): Promise<CommandPage | null>;
  stop(): void;
}

export function syncCommands(o: {
  role: ConsoleRole;
  /** 처음 목록 조회부터 실을 필터(목록 주소에서 읽은 값) */
  filters?: CommandListFilters;
  onList: (page: CommandPage) => void;
  onDetail: (detail: CommandDetail) => void;
  onListError?: () => void;
  onDetailError?: () => void;
}): CommandSync {
  const canDetail = o.role === 'operator' || o.role === 'commander';
  let selected: string | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 늦게 온 응답이 새 응답을 덮지 않게 요청마다 번호를 단다 */
  let listSeq = 0;
  let detailSeq = 0;
  /** 지금 목록 조회에 실을 서버 필터(처음엔 목록 주소의 값) */
  let filters: CommandListFilters = o.filters ?? {};

  const clearTimer = () => {
    if (timer !== undefined) globalThis.clearTimeout(timer);
    timer = undefined;
  };

  /** 지금 거르기로 목록 한 쪽을 읽는다 */
  async function fetchPage(cursor?: string): Promise<CommandPage> {
    const { listOpsCommands } = await import('@peaket/api-client/endpoints/ops');
    // 화면 모델의 상태 값은 계약 생성 모델과 같은 값이다(둘 다 openapi에서 온다)
    const state = filters.state && filters.state.length > 0 ? ([...filters.state] as ListOpsCommandsStateItem[]) : undefined;
    const type = filters.type ? (filters.type as ListOpsCommandsType) : undefined;
    const r = await listOpsCommands({ limit: 100, ...(state ? { state } : {}), ...(type ? { type } : {}), ...(cursor ? { cursor } : {}) });
    return mapCommandList(r.data as Parameters<typeof mapCommandList>[0]);
  }

  async function readList(): Promise<void> {
    if (stopped || !ensureConsoleApi()) return;
    const seq = (listSeq += 1);
    try {
      const page = await fetchPage();
      if (stopped || seq !== listSeq) return;
      o.onList(page);
    } catch {
      if (!stopped && seq === listSeq) o.onListError?.();
    }
  }

  async function readDetail(id: string): Promise<void> {
    if (stopped || !canDetail || selected !== id || !ensureConsoleApi()) return;
    clearTimer();
    const seq = (detailSeq += 1);
    try {
      const { getOpsCommand } = await import('@peaket/api-client/endpoints/ops');
      const r = await getOpsCommand(id);
      if (stopped || selected !== id || seq !== detailSeq) return;
      const d = r.data as CommandDetail;
      o.onDetail(d);
      if (MOVING.has(d.state ?? '') || applyCheckMoving((d as { delivery?: CardDelivery | null }).delivery)) timer = globalThis.setTimeout(() => void readDetail(id), DETAIL_REREAD_MS);
    } catch {
      if (!stopped && selected === id && seq === detailSeq) o.onDetailError?.();
    }
  }

  const offCommand = onLive('command', (data) => {
    if (stopped) return;
    const id = (data as { commandId?: unknown } | null)?.commandId;
    void readList();
    if (typeof id === 'string' && id === selected) void readDetail(id);
  });
  const offReset = onLive('reset', () => {
    if (stopped) return;
    void readList();
    if (selected) void readDetail(selected);
  });

  void readList();

  return {
    select(commandId) {
      if (stopped) return;
      selected = commandId;
      clearTimer();
      detailSeq += 1;
      if (commandId) void readDetail(commandId);
    },
    refresh() {
      if (stopped) return;
      void readList();
      if (selected) void readDetail(selected);
    },
    setFilters(next) {
      if (stopped) return;
      filters = next;
      void readList();
    },
    async more(cursor) {
      const before = filters;
      const page = await fetchPage(cursor);
      return stopped || filters !== before ? null : page;
    },
    stop() {
      stopped = true;
      clearTimer();
      offCommand();
      offReset();
    },
  };
}
