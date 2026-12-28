// SCR-053 스캐너 기기 목록의 질의(docs/frontend.md §3.1.1). 파트너사 이름은 다른 화면과 나눠 쓴다(shared/api/promoters-query.ts).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { infiniteQueryOptions, type QueryClient } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readOps } from '@/shared/api/ops-read';
import { mapDeviceList } from './devices';

const DEVICES = '/v1/ops/scanner-devices';
const query = { limit: 100 };

export const scannerDevicesQuery = infiniteQueryOptions({
  // 이어 받는 질의는 값의 꼴이 한 쪽짜리 질의와 달라 같은 키를 쓰면 안 된다
  queryKey: [...apiKey(DEVICES, { query }), 'pages'],
  queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsScannerDevices({ ...query, ...cursorParam(pageParam) }, { signal })),
  initialPageParam: null as string | null,
  getNextPageParam: nextCursorOf,
  select: ({ pages }) => pages.flatMap((page) => mapDeviceList(page).items),
  ...FRESHNESS.account,
});

/** 기기를 등록하거나 폐기했다 */
export const scannerDevicesChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(DEVICES) });
