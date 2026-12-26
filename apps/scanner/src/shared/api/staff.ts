// 승인한 스태프 세션의 정보(openapi ScannerTokenStaff, ADR-0521 결정 6). 토큰 응답과 기기에 저장한 세션이 같은 모양이다.

export interface ScannerStaff {
  nickname?: string;
  role: 'gate_staff' | 'gate_lead';
  /** 현장 책임자가 대신 승인한 세션인가(권한은 일반 스태프다) */
  proxy: boolean;
  eventId: string;
  validFrom: string;
  validUntil: string;
}

/** 모양이 틀리면 undefined다. 부르는 쪽은 그 칸만 빼고 로그인을 막지 않는다 */
export function scannerStaffOf(v: unknown): ScannerStaff | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const { nickname, role, proxy, eventId, validFrom, validUntil } = v as Record<string, unknown>;
  if (role !== 'gate_staff' && role !== 'gate_lead') return undefined;
  if (typeof proxy !== 'boolean' || typeof eventId !== 'string' || typeof validFrom !== 'string' || typeof validUntil !== 'string') return undefined;
  return { ...(typeof nickname === 'string' && nickname !== '' ? { nickname } : {}), role, proxy, eventId, validFrom, validUntil };
}

/** 예외 통과·확인 스캔·현장 관리를 쓸 수 있는가. 역할을 모르면 일반 스태프로 본다 */
export function isLeadStaff(staff: Pick<ScannerStaff, 'role' | 'proxy'> | undefined): boolean {
  return staff !== undefined && staff.role === 'gate_lead' && !staff.proxy;
}
