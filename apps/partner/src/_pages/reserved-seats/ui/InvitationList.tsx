'use client';
// 발행한 초대권. 받는 사람의 이름이 보여, 누른 뒤에만 읽는다(볼 때마다 접속기록이 남는다).
import { useState } from 'react';
import type { Invitation, ReservedSeatBoard } from '@peaket/api-client/model';
import { useQuery } from '@tanstack/react-query';
import { reclaimInvitation } from '@/shared/api/partner-live';
import { invitationsQuery } from '@/shared/api/queries/reserved-seats';
import { kstStamp } from '@/shared/lib/kst';
import { asyncReadOf, EmptyCard, ErrorCard, LoadingCard, RefreshError } from '@/shared/ui/Async';
import type { ReservedSeatWork } from '../model/use-reserved-seat-work';
import { WorkDialog } from './WorkDialog';

const STATUS_LABEL: Readonly<Record<string, string>> = { ISSUING: '표를 만드는 중', ISSUED: '발행함', RECLAIMED: '거둠', EVENT_CANCELLED: '회차 취소로 무효' };
const NAME_ERASED = '보관 기간이 끝나 지움';

export interface InvitationListProps {
  board: ReservedSeatBoard;
  work: ReservedSeatWork;
}

export function InvitationList({ board, work }: InvitationListProps) {
  const [isShown, setIsShown] = useState(false);
  const [reclaiming, setReclaiming] = useState<Invitation | null>(null);
  return (
    <section className="card col gap-4 p-4 md:p-6" aria-labelledby="rs-inv-h">
      <div className="row between wrap" style={{ gap: 8 }}>
        <h3 className="t-md fw-b" id="rs-inv-h">
          초대권 {board.invitationCount}장 / {board.invitationLimit}장
        </h3>
        {isShown ? null : (
          <button className="btn btn-outline btn-sm" type="button" onClick={() => setIsShown(true)}>
            받는 사람 보기
          </button>
        )}
      </div>
      <p className="t-sm muted">받는 사람의 이름이 보입니다. 누가 언제 보았는지 기록이 남고, 회차가 끝나고 한 달 뒤 이름을 지웁니다.</p>
      {isShown ? (
        <Invitations
          eventId={board.eventId}
          onReclaim={(invitation) => {
            work.clear();
            setReclaiming(invitation);
          }}
        />
      ) : null}
      {reclaiming === null ? null : <ReclaimDialog eventId={board.eventId} invitation={reclaiming} work={work} onClose={() => setReclaiming(null)} />}
    </section>
  );
}

function Invitations({ eventId, onReclaim }: { eventId: string; onReclaim: (invitation: Invitation) => void }) {
  const read = asyncReadOf(useQuery(invitationsQuery(eventId)));
  if (read.status === 'loading') return <LoadingCard label="초대권을 불러오는 중입니다" />;
  if (read.status === 'error') return <ErrorCard title="초대권을 불러오지 못했습니다" error={read.error} onRetry={read.reload} fallback="잠시 뒤 다시 불러와 주세요." />;
  if (read.data.length === 0) return <EmptyCard title="발행한 초대권이 없습니다">위 목록에서 유보석을 고르고 [초대권 발행]을 눌러 주세요.</EmptyCard>;
  return (
    <>
      <RefreshError read={read} title="초대권을 다시 불러오지 못했습니다" />
      <div className="table-wrap table-scroll" role="region" aria-label="초대권 표" tabIndex={0}>
        <table className="table dense max-lg:min-w-[720px]">
          <thead>
            <tr>
              <th scope="col">받는 사람</th>
              <th scope="col">좌석</th>
              <th scope="col">상태</th>
              <th scope="col">발행한 때</th>
              <th scope="col">표를 준 때</th>
              <th scope="col">
                <span className="sr-only">할 일</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {read.data.map((i) => (
              <tr key={i.invitationId}>
                <td>
                  {i.recipientName ?? <span className="muted">{NAME_ERASED}</span>}
                  {i.recipientPhoneLast4 ? <span className="muted"> · {i.recipientPhoneLast4}</span> : null}
                </td>
                <td>
                  {i.seatLabel} <span className="muted">{i.tierName}</span>
                </td>
                <td>{STATUS_LABEL[i.status] ?? '확인 중'}</td>
                <td className="num">{kstStamp(i.createdAt)}</td>
                <td className="num">{kstStamp(i.printedAt)}</td>
                <td>
                  {i.status === 'ISSUED' ? (
                    <button className="btn btn-outline btn-sm" type="button" aria-label={`${i.seatLabel} 초대권 거두기`} onClick={() => onReclaim(i)}>
                      거두기
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

interface ReclaimDialogProps {
  eventId: string;
  invitation: Invitation;
  work: ReservedSeatWork;
  onClose: () => void;
}

function ReclaimDialog({ eventId, invitation, work, onClose }: ReclaimDialogProps) {
  async function reclaim(): Promise<string> {
    await reclaimInvitation(eventId, invitation.invitationId);
    return `${invitation.seatLabel} 초대권을 거뒀습니다. 좌석은 유보석으로 남아 있습니다.`;
  }
  return (
    <WorkDialog title="초대권을 거둡니다" submitLabel="거두기" blockedText={null} work={work} onSubmit={() => work.run(reclaim, onClose)} onClose={onClose}>
      <p className="t-sm">
        {invitation.seatLabel}의 표가 무효가 됩니다. {invitation.printedAt ? '이미 종이 표를 드렸습니다. 그 표로는 들어올 수 없으니 손님에게 알려 주세요.' : '좌석은 유보석으로 남아 다른 손님에게 다시 발행하거나 풀 수 있습니다.'}
      </p>
    </WorkDialog>
  );
}
