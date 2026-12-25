// SCR-053 스캐너 기기 목록의 질의(docs/frontend.md §3.1.1). 파트너사 이름은 다른 화면과 나눠 쓴다(shared/api/promoters-query.ts).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import { mapDeviceList } from './devices';

const DEVICES = '/v1/ops/scanner-devices';

export const scannerDevicesQuery = queryOptions({
  queryKey: apiKey(DEVICES, { query: { limit: 100 } }),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsScannerDevices({ limit: 100 }, { signal })),
  select: mapDeviceList,
  ...FRESHNESS.account,
});

/** 기기를 등록하거나 폐기했다 */
export const scannerDevicesChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(DEVICES) });
