// 관리 계정 개인정보 접근 사건 `audit.data-accessed`(소유자 결정 2026-11-16 OPEN[43], ADR-0278 결정 3·5).
// - 파트너 예매자 명단 보기 한 페이지(LIST)·내려받기 한 번(DOWNLOAD)마다 사건 하나를 core Outbox에 쓴다.
// - 사건의 `eventKey`가 ops `admin_data_access.id`다. 보기는 새 UUIDv7, 내려받기는 `attendee_export.id`다.
// - 행위자의 표시 이름은 싣지 않는다(식별자는 계정 ID). 접속지(IP 원문)는 ops 행에만 쓰고 체인에는 해시로만 들어간다.
// - 칸이 빠졌거나(빈 문자열 포함) 접속지가 IP 모양이 아니면 트랜잭션을 열기 전에 실패한다. 오류 글에 값을 싣지 않는다.
import { isIP } from 'node:net';
import type { AttendeeExportRecord } from './export.js';
import type { AttendeeViewRecord } from './ports.js';

export const DATA_ACCESSED_TOPIC = 'audit.data-accessed';

/** 계약 asyncapi DataAccessed와 같은 칸(생성 Zod로 검사한다) */
export interface DataAccessedEvent {
  eventKey: string;
  sourceService: 'core-svc';
  actorAccountId: string;
  actorRole: string;
  action: 'LIST' | 'DOWNLOAD';
  targetKind: 'ATTENDEE_LIST';
  promoterId: string;
  eventId: string;
  pageLimit?: number;
  cursor?: string;
  reason?: string;
  format?: 'CSV' | 'XLSX' | 'PDF';
  targetCount: number;
  sourceIp: string;
  occurredAt: string;
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 명단 보기(LIST): 페이지 조건만 있고 내려받기 칸은 없다 */
function assertListShape(e: DataAccessedEvent): void {
  if (e.reason !== undefined || e.format !== undefined) throw new Error('접속기록 사건의 보기 모양에 내려받기 칸이 있다');
  if (e.pageLimit === undefined || !Number.isInteger(e.pageLimit) || e.pageLimit < 1) throw new Error('접속기록 사건의 보기 limit이 없다');
  if (e.cursor !== undefined && !nonEmpty(e.cursor)) throw new Error('접속기록 사건의 커서가 비었다');
}

/** 명단 내려받기(DOWNLOAD): 사유·형식이 있고 페이지 조건은 없다 */
function assertDownloadShape(e: DataAccessedEvent): void {
  if (!nonEmpty(e.reason)) throw new Error('접속기록 사건의 내려받기 사유가 없다');
  if (e.format !== 'CSV' && e.format !== 'XLSX' && e.format !== 'PDF') throw new Error('접속기록 사건의 내려받기 형식이 없다');
  if (e.pageLimit !== undefined || e.cursor !== undefined) throw new Error('접속기록 사건의 내려받기 모양에 보기 칸이 있다');
}

/**
 * 사건 모양을 다시 본다. 계약 Zod(어댑터 `data-accessed-outbox.ts`)가 잡지 못하는 조합
 * (LIST의 사유·형식, DOWNLOAD의 페이지 조건 등)을 도메인에서 닫는다.
 */
function assertDataAccessed(e: DataAccessedEvent): void {
  if (!nonEmpty(e.actorRole)) throw new Error('접속기록 사건의 행위자 역할이 비었다');
  if (e.sourceService !== 'core-svc') throw new Error('접속기록 사건의 낸 서비스가 core-svc가 아니다');
  if (!UUID.test(e.eventKey) || !UUID.test(e.actorAccountId)) throw new Error('접속기록 사건의 식별자가 UUID가 아니다');
  if (!UUID.test(e.promoterId) || !UUID.test(e.eventId)) throw new Error('접속기록 사건의 파트너·회차 식별자가 UUID가 아니거나 비었다');
  if (!Number.isInteger(e.targetCount) || e.targetCount < 0) throw new Error('접속기록 사건의 건수가 0 이상의 정수가 아니다');
  if (isIP(e.sourceIp) === 0) throw new Error('접속기록 사건의 접속지가 IP 모양이 아니다');
  if (Number.isNaN(Date.parse(e.occurredAt))) throw new Error('접속기록 사건의 접근 시각을 읽지 못했다');
  if (e.action === 'LIST') assertListShape(e);
  else if (e.action === 'DOWNLOAD') assertDownloadShape(e);
  else throw new Error('접속기록 사건의 행동이 모르는 값이다');
  if (e.targetKind !== 'ATTENDEE_LIST') throw new Error('접속기록 사건의 대상 종류가 모르는 값이다');
}

/** 명단 보기 한 페이지의 LIST 사건. `eventKey`는 이 접속기록 행의 UUIDv7이다 */
export function listAccessEvent(view: AttendeeViewRecord): DataAccessedEvent {
  const event: DataAccessedEvent = {
    eventKey: view.auditId,
    sourceService: 'core-svc',
    actorAccountId: view.actorAccountId,
    actorRole: view.actorRole,
    action: 'LIST',
    targetKind: 'ATTENDEE_LIST',
    promoterId: view.promoterId,
    eventId: view.eventId,
    pageLimit: view.filter.limit,
    ...(view.filter.cursor !== undefined ? { cursor: view.filter.cursor } : {}),
    targetCount: view.count,
    sourceIp: view.clientIp,
    occurredAt: view.createdAt.toISOString(),
  };
  assertDataAccessed(event);
  return event;
}

/** 명단 내려받기 한 번의 DOWNLOAD 사건. `eventKey`는 내려받기 이력의 `exportId`다 */
export function downloadAccessEvent(record: AttendeeExportRecord, access: { clientIp: string }): DataAccessedEvent {
  const event: DataAccessedEvent = {
    eventKey: record.exportId,
    sourceService: 'core-svc',
    actorAccountId: record.actorAccountId,
    actorRole: record.actorRole,
    action: 'DOWNLOAD',
    targetKind: 'ATTENDEE_LIST',
    promoterId: record.promoterId,
    eventId: record.eventId,
    reason: record.reason,
    format: record.format,
    targetCount: record.count,
    sourceIp: access.clientIp,
    occurredAt: record.createdAt.toISOString(),
  };
  assertDataAccessed(event);
  return event;
}
