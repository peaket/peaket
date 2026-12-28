// 상태 띠에 보일 값(d5 §3.4·§8.1). 모르는 값은 칸을 두지 않는다.
import { formatAge } from '../../../shared/api/live.ts';
import type { ScannerStaff } from '../../../shared/api/staff.ts';
import type { Placement } from '../../../entities/event-package/index.ts';

export interface StripView {
  user?: { name: string };
  role?: { label: string; tone: 'lead' | 'staff' | 'proxy' };
  zone?: string;
  mode?: 'in' | 'out';
  network: { online: true } | { online: false; label: string };
  queue: number;
}

export function roleViewOf(staff: Pick<ScannerStaff, 'role' | 'proxy'>): NonNullable<StripView['role']> {
  if (staff.proxy) return { label: '현장 스태프 권한(대리)', tone: 'proxy' };
  if (staff.role === 'box_office') return { label: '매표 담당', tone: 'staff' };
  return staff.role === 'gate_lead' ? { label: '현장 책임자', tone: 'lead' } : { label: '현장 스태프', tone: 'staff' };
}

/** 배치 구역의 화면 이름(예: 동문 → 동문 구역) */
export const zoneLabelOf = (gateZone: string): string => (gateZone.endsWith('구역') ? gateZone : `${gateZone} 구역`);

export function offlineLabelOf(lastChangesAtMs: number | undefined, nowMs: number): string {
  return lastChangesAtMs === undefined ? '오프라인' : `오프라인 · 마지막 변경분 ${formatAge(Math.max(0, nowMs - lastChangesAtMs))}`;
}

export function stripViewOf(i: {
  view: { placement?: Placement; queue: number; lastChangesAtMs?: number };
  staff: ScannerStaff | undefined;
  online: boolean;
  nowMs: number;
}): StripView {
  const { placement, queue, lastChangesAtMs } = i.view;
  return {
    ...(i.staff?.nickname ? { user: { name: i.staff.nickname } } : {}),
    ...(i.staff ? { role: roleViewOf(i.staff) } : {}),
    ...(placement ? { zone: zoneLabelOf(placement.gateZone), mode: placement.mode === 'OUT' ? ('out' as const) : ('in' as const) } : {}),
    network: i.online ? { online: true } : { online: false, label: offlineLabelOf(lastChangesAtMs, i.nowMs) },
    queue,
  };
}
