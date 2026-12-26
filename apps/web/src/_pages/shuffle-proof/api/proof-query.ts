// 셔플 공시 기록(GET /v1/queue/{eventId}/shuffle-proof, 인증 없음)의 질의.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import { getQueueShuffleProof } from '@peaket/api-client/endpoints/queue';
import type { ShuffleProof } from '@/entities/shuffle-proof';
import { ensureBrowserApi } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { ORIGINS } from '@/shared/config/origins';
import { dateTimeText } from '@/shared/lib/kst';
import { dateTimeSecText, timeSecText } from '../model/proof-time';
import { buildProofView, type ProofDto, type ProofFlags } from '../model/proof-view';

export interface LoadedProof {
  api: ProofDto;
  proof: ShuffleProof;
  flags: ProofFlags;
}

export const lateProof = (eventId: string): LateSource<LoadedProof> =>
  lateSource(webQueryClient(), {
    queryKey: [...apiKey('/v1/queues/{eventId}/shuffle-proof', { params: { eventId } }), 'view'],
    queryFn: async ({ signal }): Promise<LoadedProof> => {
      ensureBrowserApi();
      const api = (await getQueueShuffleProof(eventId, { signal })).data as unknown as ProofDto;
      return { api, ...buildProofView(api, { nowMs: Date.now(), filesOrigin: ORIGINS.queueFiles, fmt: { dateTime: dateTimeText, dateTimeSec: dateTimeSecText, timeSec: timeSecText } }) };
    },
    ...FRESHNESS.publicContent,
  });
