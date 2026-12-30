// 재승인 대기 변경분(production.pending_revision)의 JSON을 읽고 쓰는 모양(ADR-0198 결정 3, ADR-0261 결정 1·4). 날짜는 ISO 글로 둔다.
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import type { EventEditable, SaleState } from '../../domain/sale-ports.js';

/** 회차 하나에서 고친 칸만 */
export type StoredChange = Partial<Record<keyof EventEditable, string | number | boolean | null>>;
export type Revision = { addedEvents?: Record<string, unknown>[]; eventChanges?: Record<string, StoredChange>; salePolicy?: SalePolicyRule[]; [k: string]: unknown };

const DATE_FIELDS = new Set<keyof EventEditable>(['openAt', 'startsAt', 'endsAt', 'entryOpensAt']);

export const revisionOf = (p: { pendingRevision: unknown }): Revision => (p.pendingRevision ?? {}) as Revision;

export const toStoredChange = (c: Partial<EventEditable>): StoredChange =>
  Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : (v as string | number | boolean | null)]));

const fromStoredChange = (c: StoredChange): Partial<EventEditable> =>
  Object.fromEntries(Object.entries(c).map(([k, v]) => [k, DATE_FIELDS.has(k as keyof EventEditable) && typeof v === 'string' ? new Date(v) : v])) as Partial<EventEditable>;

export const eventChangesOf = (rev: Revision): SaleState['eventChanges'] => Object.fromEntries(Object.entries(rev.eventChanges ?? {}).map(([id, c]) => [id, fromStoredChange(c)]));
