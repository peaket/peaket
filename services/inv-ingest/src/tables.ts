// 조사 저장소의 표 이름과 두 갈래(docs/data.md '부정 예매 사후 조사의 표').
export const INV_TABLES = ['inv.inv_request', 'inv.inv_step', 'inv.inv_behavior', 'inv.inv_link'] as const;
export type InvTable = (typeof INV_TABLES)[number];

/** 공연일 + 30일에 원래 IP를 바꾼 값으로 줄인 요청 */
export const REDUCED_TABLE = 'inv.inv_request_reduced';
export type StoredTable = InvTable | typeof REDUCED_TABLE;
export const STORED_TABLES: readonly StoredTable[] = [...INV_TABLES, REDUCED_TABLE];

/** 원래 IP·암호화 연결 지문·끝단 봇 라벨·행동 요약이 든 표 */
export const RAW_TABLES: readonly StoredTable[] = ['inv.inv_request', 'inv.inv_behavior'];
export const KEPT_TABLES: readonly StoredTable[] = STORED_TABLES.filter((t) => !RAW_TABLES.includes(t));
