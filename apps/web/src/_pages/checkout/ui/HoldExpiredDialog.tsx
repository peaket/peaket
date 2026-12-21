'use client';
// SCR-011 홀드 만료 대화상자. 만료 때만 보여서 실제 결제 화면은 필요할 때 싣는다(CheckoutLive의 lazy, docs/frontend.md §5.8 '결제 화면' 첫 JS 180kB).
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Dialog } from '@peaket/ds/Dialog';

/** 홀드 만료(결제창 열기 전): 휴대폰은 아래 시트, 태블릿·데스크톱은 가운데 대화상자. 세션이 남아 있으면 좌석으로, 끝났으면 대기열로 보낸다 */
export function HoldExpiredDialog({ queueHref, seatsHref }: { queueHref: string; seatsHref?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const toSeats = seatsHref !== undefined;
  const href = toSeats ? seatsHref : queueHref;
  return (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      layout="auto"
      icon="clock"
      iconTone="warning"
      title="홀드 시간이 끝났습니다"
      description={toSeats ? '요금은 청구되지 않습니다. 남은 예매 시간 안에 좌석을 다시 고를 수 있습니다' : '요금은 청구되지 않습니다. 대기열에 다시 입장해야 합니다'}
      actions={
        // dim(바깥) 닫기는 이 대화상자만 닫고 이동하지 않는다. 이동은 이 버튼을 누를 때만 한다
        <button className="btn btn-primary btn-lg w-full md:w-auto" type="button" onClick={() => router.push(href)}>
          {toSeats ? '좌석 다시 고르기' : '대기열로 돌아가기'}
        </button>
      }
    />
  );
}
