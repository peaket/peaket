'use client';
// 풀기 전에 묻는다. 푼 좌석은 팬이 바로 살 수 있어 되돌리려면 다시 유보해야 한다.
import { releaseReservedSeats } from '@/shared/api/partner-live';
import { unmarkedViewText } from '../model/restricted-view';
import type { SeatWorkProps } from './seat-work';
import { WorkDialog } from './WorkDialog';

export type ReleaseDialogProps = SeatWorkProps;

export function ReleaseDialog({ board, seats, work, onDone, onClose }: ReleaseDialogProps) {
  const invited = seats.filter((s) => s.invited).length;
  const restrictedView = seats.filter((s) => s.restrictedView).length;
  const isOnlineSaleEnded = Date.parse(board.onlineSaleEndsAt) <= Date.now();

  async function release(): Promise<string> {
    const count = await releaseReservedSeats(board.eventId, seats.map((s) => s.reservationId));
    return isOnlineSaleEnded ? `${count}석을 풀었습니다. 온라인 판매가 끝나 매표소에서만 팔 수 있습니다.` : `${count}석을 풀었습니다.`;
  }

  return (
    <WorkDialog
      title={`유보석 ${seats.length}석을 풉니다`}
      submitLabel="풀기"
      blockedText={invited > 0 ? `초대권이 나간 좌석 ${invited}석이 들어 있습니다. 빼거나 초대권을 먼저 거둬 주세요.` : unmarkedViewText(seats)}
      work={work}
      onSubmit={() => work.run(release, onDone)}
      onClose={onClose}
    >
      <p className="t-sm">{isOnlineSaleEnded ? '온라인 판매가 끝났습니다. 푼 좌석은 매표소에서만 팔 수 있습니다.' : '승인을 다시 받지 않고, 누르는 순간 팬이 살 수 있는 좌석이 됩니다.'}</p>
      {restrictedView === 0 ? null : (
        <div className="banner banner-info" role="note">
          <div className="banner-body">시야 제한 좌석 {restrictedView}석은 팬이 좌석을 고르기 전과 주문할 때 &apos;시야 제한&apos;으로 보입니다.</div>
        </div>
      )}
    </WorkDialog>
  );
}
