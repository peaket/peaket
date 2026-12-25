import type { QueryClient } from '@tanstack/react-query';
import { webQueryClient } from './query-client';

const BOOKING_PATH = /^\/v1\/(?:tickets|orders|shop\/orders)(?:\/|$)/;

/** 예매·주문이 확정되거나 취소됐다. 받아 둔 티켓과 주문을 다음에 보일 때 새로 받게 한다(보고 있는 것은 바로) */
export const bookingsChanged = (client: QueryClient = webQueryClient()): Promise<void> =>
  client.invalidateQueries({ predicate: ({ queryKey: [path] }) => typeof path === 'string' && BOOKING_PATH.test(path) });
