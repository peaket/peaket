// 분석 도우미의 조회와 쓰기(docs/features/analytics.md §8.6.9, docs/frontend.md §3.1.1).
import type { AnalysisAnswer, AnalysisQuestion, AnalysisSettingsUpdate } from '@peaket/api-client/model';
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';

/** 답을 만드는 동안 되묻는 간격 [가정] */
const ASK_AGAIN_MS = 1_000;

export const canUseAssistant = (role: string | null | undefined): boolean => role === 'viewer' || role === 'operator' || role === 'commander';

export const assistantQuery = queryOptions({
  queryKey: apiKey('/v1/ops/analysis-assistant'),
  queryFn: ({ signal }) => readOps((ops) => ops.getOpsAnalysisAssistant({ signal })),
  ...FRESHNESS.account,
});

const conversationKey = (conversationId: string) => apiKey('/v1/ops/analysis-conversations/{conversationId}', { params: { conversationId } });

/** 도는 질문이 있으면 1초마다 되묻는다. 답을 받은 대화는 다시 읽지 않는다 */
export const conversationQuery = (conversationId: string) =>
  queryOptions({
    queryKey: conversationKey(conversationId),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsAnalysisConversation(conversationId, { signal })),
    select: (c): readonly AnalysisQuestion[] => c.questions,
    refetchInterval: ({ state }) => (state.data?.questions.some((q) => q.status === 'RUNNING') ? ASK_AGAIN_MS : false),
    ...FRESHNESS.account,
  });

export const conversationsQuery = queryOptions({
  queryKey: apiKey('/v1/ops/analysis-conversations'),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsAnalysisConversations({ signal })),
  select: (list) => list.items,
  ...FRESHNESS.decision,
});

export const pinsQuery = queryOptions({
  queryKey: apiKey('/v1/ops/analysis-pins'),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsAnalysisPins({ signal })),
  select: (list) => list.items,
  ...FRESHNESS.account,
});

export const pinViewQuery = (eventId: string, pinId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/events/{eventId}/analysis-pins/{pinId}', { params: { eventId, pinId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsEventAnalysisPin(eventId, pinId, { signal })),
    ...FRESHNESS.account,
  });

export const settingsQuery = queryOptions({
  queryKey: apiKey('/v1/ops/analysis-settings'),
  queryFn: ({ signal }) => readOps((ops) => ops.getOpsAnalysisSettings({ signal })),
  ...FRESHNESS.decision,
});

export const reviewsQuery = queryOptions({
  queryKey: apiKey('/v1/ops/analysis-reviews'),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsAnalysisReviews({ signal })),
  select: (list) => list.items,
  ...FRESHNESS.decision,
});

/** 열 때마다 감사 기록이 남아 고른 것만 한 번 읽는다 */
export const reviewQuery = (questionId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/analysis-reviews/{questionId}', { params: { questionId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsAnalysisReview(questionId, { signal })),
    ...FRESHNESS.decision,
  });

export const reload = {
  conversation: (client: QueryClient, conversationId: string) => client.invalidateQueries({ queryKey: conversationKey(conversationId) }),
  assistant: (client: QueryClient) => client.invalidateQueries({ queryKey: assistantQuery.queryKey }),
  pins: (client: QueryClient) => client.invalidateQueries({ queryKey: pinsQuery.queryKey }),
  settings: (client: QueryClient) => client.invalidateQueries({ queryKey: settingsQuery.queryKey }),
  reviews: (client: QueryClient) => client.invalidateQueries({ predicate: ({ queryKey: [path] }) => typeof path === 'string' && path.startsWith('/v1/ops/analysis-reviews') }),
};

type Template = AnalysisAnswer['blocks'][number]['template'];

export const send = {
  ask: (eventId: string, body: { text: string; conversationId?: string; expectedAnswer?: string }) => readOps((ops) => ops.createOpsAnalysisQuestion(eventId, body)),
  cancel: (questionId: string) => readOps((ops) => ops.createOpsAnalysisCancellation(questionId)),
  feedback: (questionId: string, feedback: 'GOOD' | 'BAD') => readOps((ops) => ops.putOpsAnalysisFeedback(questionId, { feedback })),
  pin: (questionId: string, template: Template) => readOps((ops) => ops.createOpsAnalysisPin({ questionId, template: template as Parameters<typeof ops.createOpsAnalysisPin>[0]['template'] })),
  unpin: (pinId: string) => readOps((ops) => ops.deleteOpsAnalysisPin(pinId)),
  settings: (version: number, change: AnalysisSettingsUpdate) => readOps((ops) => ops.updateOpsAnalysisSettings(change, { headers: { 'If-Match': `"${version}"` } })),
  expectedAnswer: (questionId: string, expectedAnswer: string) => readOps((ops) => ops.putOpsAnalysisExpectedAnswer(questionId, { expectedAnswer })),
  verdict: (questionId: string, verdict: 'CORRECT' | 'WRONG' | 'UNKNOWN') => readOps((ops) => ops.putOpsAnalysisVerdict(questionId, { verdict })),
};

/** 답의 표를 CSV로 받는다. 내려받은 일은 서버가 감사 기록에 남긴다 */
export async function downloadCsv({ questionId, answer }: { questionId: string; answer: AnalysisAnswer }): Promise<void> {
  const text = await readOps<unknown>((ops) => ops.createOpsAnalysisExport(questionId));
  if (typeof text !== 'string') throw new Error('CSV의 모양이 다르다');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${answer.provenance.source === 'AI_SQL' ? 'ai-query' : 'analysis'}-${questionId.slice(0, 8)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
