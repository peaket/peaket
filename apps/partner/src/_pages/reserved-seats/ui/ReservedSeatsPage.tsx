// SCR-075 유보석·초대권(/events/[id]/reserved-seats, docs/features/reserved-seats.md). 소문자 UUID 공연이면 실제 화면, 목업 공연이면 미리보기다.
import { readParam, type RouteProps } from '@/shared/lib/preview';
import { LiveReservedSeats } from './LiveReservedSeats';
import { PreviewReservedSeats } from './PreviewReservedSeats';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function ReservedSeatsPage({ params, searchParams }: RouteProps<{ id: string }>) {
  const { id } = await params;
  if (UUID.test(id)) return <LiveReservedSeats productionId={id} round={readParam(await searchParams, 'round')} />;
  return <PreviewReservedSeats id={id} />;
}
