// 공연 그림의 조회와 쓰기(SCR-048 ⑧, ADR-0582 결정 6). 화면은 이 파일로만 부른다.
// 내려간 그림은 목록에 실려 오지 않는다. 눌러서 여는 요청 하나가 열람 기록 하나이고, 받은 그림은 캐시에 두지 않는다(docs/frontend.md §3.1.1 '열람 기록이 남는 조회').
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { ImageTakedownBasis, OpsProductionImagesImagesItem } from '@peaket/api-client/model';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';

export type OpsImage = OpsProductionImagesImagesItem;

const imagesKey = (productionId: string) => apiKey('/v1/ops/productions/{productionId}/images', { params: { productionId } });

/** 공연 이름이나, 공연·회차·그림의 ID나 주소로 찾는다 */
export const productionsQuery = (q: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/productions', { query: { q } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsProductions({ q }, { signal })),
    ...FRESHNESS.account,
  });

export const productionImagesQuery = (productionId: string) =>
  queryOptions({
    queryKey: imagesKey(productionId),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsProductionImages(productionId, { signal })),
    ...FRESHNESS.decision,
  });

export const productionImagesChanged = (client: QueryClient, productionId: string): Promise<void> => client.invalidateQueries({ queryKey: imagesKey(productionId) });

/** 비공개 자리의 그림을 연다. 열 때마다 기록이 남는다. 파일이 없으면 null이다 */
export async function openHiddenImage(imageId: string): Promise<string | null> {
  return (await readOps((ops) => ops.createOpsProductionImageView(imageId))).image;
}

export type ImageAction = { kind: 'TAKE_DOWN'; basis: ImageTakedownBasis; reason: string } | { kind: 'RESTORE'; reason: string };

export async function moderateImage(imageId: string, action: ImageAction): Promise<void> {
  await readOps((ops): Promise<{ data: unknown }> =>
    action.kind === 'TAKE_DOWN' ? ops.createOpsProductionImageTakedown(imageId, { basis: action.basis, reason: action.reason }) : ops.createOpsProductionImageRestoration(imageId, { reason: action.reason }),
  );
}
