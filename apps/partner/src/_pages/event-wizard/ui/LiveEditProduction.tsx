'use client';
// SCR-021 등록 정보(수정) 실제 화면 — openapi GET·PATCH /v1/partner/productions/{productionId}(d5 §6.4, ADR-0198 결정 1).
// 소문자 UUID 실제 공연은 서버의 등록 값·회차·판매 승인 상태를 그리고, 목업 공연은 ?state= 미리보기(EventWizardPage)에만 쓴다.
// 저장은 바뀐 칸만 PATCH로 보내고 GET의 ETag(없으면 같은 판인 version)를 If-Match로 쓴다. 좌석맵·판매 정책은 각자 화면이 맡는다.
// 공연 상세는 다른 공연 화면과 같은 질의로 읽되 열 때마다 새로 받는다. 폼에는 그때의 값과 판만 넣고, 뒤에서 다시 받은 값이 쓰던 글을 덮지 않는다(frontend.md §3.1.1).
// 승인 이력이 있는 공연의 공연장은 읽기 전용이다(같은 공연장·배치본, ADR-0093).
// 이 파일은 읽기와 여닫기만 한다. 입력과 저장은 EditWorkspace와 use-edit-form이 갖는다.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PartnerProductionWithEtag } from '@/shared/api/partner-live';
import { productionChanged, productionWithEtagQuery } from '@/shared/api/queries/productions';
import { usePostcodeDocument } from '@/shared/lib/postcode-document';
import { EditWorkspace } from './live/EditWorkspace';
import { UnreadProduction } from './live/UnreadProduction';

export function LiveEditProduction({ productionId }: { productionId: string }) {
  usePostcodeDocument();
  const queryClient = useQueryClient();
  const production = useQuery({ ...productionWithEtagQuery(productionId), refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false });
  /** 폼을 시작한 서버 값. null이면 아직 열지 않았다 */
  const [start, setStart] = useState<PartnerProductionWithEtag | null>(null);

  // 다른 화면이 받아 둔 값이 아니라 이 화면이 새로 받은 값으로 시작한다
  const served = production.isSuccess && production.isFetchedAfterMount && !production.isFetching ? production.data : null;
  useEffect(() => {
    if (start === null && served !== null) setStart(served);
  }, [start, served]);

  const reread = async () => {
    const { isSuccess, data } = await production.refetch();
    return isSuccess ? data : null;
  };
  /** 이미지·회차를 저장했다. 서버 값만 새로 읽고, 폼은 연 때의 판으로 저장해야 남의 고침을 말없이 덮지 않으므로 그대로 둔다 */
  const refresh = () => void productionChanged(queryClient, productionId);

  if (start === null || !production.data) {
    if (production.isError && !production.isFetching) return <UnreadProduction productionId={productionId} error={production.error} onRetry={() => void production.refetch()} />;
    return (
      <section className="card pad-lg col" style={{ gap: 10 }} role="status">
        <h1 className="t-lg">등록 정보</h1>
        <p className="t-sm muted">공연 등록 정보를 불러오는 중…</p>
      </section>
    );
  }

  return <EditWorkspace productionId={productionId} start={start} detail={production.data.detail} isShowingOld={production.isRefetchError} onReread={reread} onRefresh={refresh} />;
}
