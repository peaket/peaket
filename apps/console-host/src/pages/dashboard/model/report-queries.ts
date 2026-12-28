// 공연 리포트의 조회와 내려받기(GET /v1/ops/events/{eventId}/reports[/{stage}]). viewer·operator·commander만 읽을 수 있다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { EventReport } from '@peaket/api-client/model';
import { queryOptions } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import type { ReportStage } from './report-view';

export const canReadReports = (role: string | null | undefined): boolean => role === 'viewer' || role === 'operator' || role === 'commander';

export const reportVersionsQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/events/{eventId}/reports', { params: { eventId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsEventReports(eventId, { signal })),
    ...FRESHNESS.account,
  });

export const reportQuery = (eventId: string, stage: ReportStage) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/events/{eventId}/reports/{stage}', { params: { eventId, stage } }),
    // 같은 경로가 Markdown 글도 주므로 생성 형은 둘의 합이다. Accept를 바꾸지 않으면 JSON이다
    queryFn: async ({ signal }) => (await readOps<unknown>((ops) => ops.getOpsEventReport(eventId, stage, { signal }))) as EventReport,
    ...FRESHNESS.account,
  });

/** 같은 리포트를 Markdown 파일로 받는다 */
export async function downloadReport(eventId: string, stage: ReportStage): Promise<void> {
  const text = await readOps<unknown>((ops) => ops.getOpsEventReport(eventId, stage, { headers: { Accept: 'text/markdown' } }));
  if (typeof text !== 'string') throw new Error('리포트 파일의 모양이 다르다');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `event-report-${eventId.slice(-8)}-${stage}.md`;
  link.click();
  URL.revokeObjectURL(url);
}
