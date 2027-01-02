// 예매자 명단과 다운로드 이력(SCR-027).
import { asBlob, type DownloadedFile, filenameOf, load } from './files.ts';

export interface AttendeeRow {
  orderId: string;
  buyerNameMasked: string;
  buyerPhoneMasked: string;
  eventId: string;
  seats: { seatLabel: string; tier: string }[];
  ticketCount: number;
}

export interface AttendeePage {
  items: AttendeeRow[];
  nextCursor: string | null;
  bookingCount: number;
  ticketCount: number;
  asOf: string;
}

export interface AttendeeExport {
  exportId: string;
  exportedAt: string;
  actorDisplayName: string;
  actorRole: string;
  reason: string;
  count: number;
  format: 'CSV' | 'XLSX' | 'PDF';
  result: 'COMPLETED' | 'FAILED';
}

export interface AttendeeExportPage {
  items: AttendeeExport[];
  nextCursor: string | null;
}

export async function listAttendees(
  eventId: string,
  query: { orderId?: string; tier?: string; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<AttendeePage> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AttendeePage>(OPERATIONS.listPartnerEventAttendees, { params: { eventId }, query, signal });
}

export async function listAttendeeExports(
  eventId: string,
  query: { cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<AttendeeExportPage> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AttendeeExportPage>(OPERATIONS.listPartnerEventAttendeeExports, { params: { eventId }, query, signal });
}

export async function createAttendeeExport(
  eventId: string,
  token: string,
  body: { reason: string; format: 'CSV' | 'XLSX' | 'PDF' },
  onProgress?: (progress: { received: number; total: number | null }) => void,
): Promise<DownloadedFile> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<Blob | string>(OPERATIONS.createPartnerEventAttendeeExport, {
    params: { eventId },
    body,
    headers: { 'X-Reauth-Token': token },
    timeoutMs: 60_000,
    ...(onProgress ? { onProgress } : {}),
  });
  return { blob: asBlob(r.data, r.headers), filename: filenameOf(r.headers, `예매자명단.${body.format.toLowerCase()}`) };
}
