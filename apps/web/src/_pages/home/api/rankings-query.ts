// 홈 랭킹 파일(GET /v1/home/rankings, 매일 한 번 게시하는 같은 출처 정적 파일)의 질의. 홈을 다시 열어도 60초 안에는 다시 받지 않는다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS } from '@peaket/api-client/query';
import { getHomeRankings } from '@peaket/api-client/endpoints/catalog';
import { queryOptions } from '@tanstack/react-query';
import { ensureBrowserApi } from '@/shared/api';
import { rankingBasis, toRankings } from '../model/feed';

export const homeRankingsQuery = queryOptions({
  queryKey: apiKey('/v1/home/rankings.json'),
  queryFn: async ({ signal }) => {
    ensureBrowserApi();
    return (await getHomeRankings({ signal })).data;
  },
  /** 2일 넘게 밀렸거나 모양이 틀린 파일이면 null이다(섹션을 숨긴다) */
  select: (file) => {
    const now = new Date();
    const rankings = toRankings(file, now);
    const basis = rankings && rankingBasis(rankings.basisDate, now);
    return rankings && basis ? { rankings, basis } : null;
  },
  ...FRESHNESS.publicContent,
});
