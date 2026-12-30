'use client';
// 등록 정보 고치기의 회차 목록(ADR-0507 결정 4, ADR-0696). 회차마다 따로 저장하고, 여기서 회차를 더하거나 승인 전 회차를 지운다.
import { useState } from 'react';
import { useAdminGate } from '@/features/admin-only';
import type { PartnerProductionOverview } from '@/shared/api/partner-live';
import { roundRowsOf, type EditRoundRow } from '../../model/edit-live';
import { canDeleteRound, roundLock, type RoundAccess, type RoundLock } from '../../model/edit-rounds';
import { ROUND_MAX } from '../../model/form';
import { AddRound } from './AddRound';
import { DeleteRound } from './DeleteRound';
import { EditRound } from './EditRound';
import { ROUND_BOX_STYLE, RoundHead } from './round-parts';

export interface EditRoundTimesProps {
  /** 서버에 저장된 공연. 러닝타임도 폼에 적던 값이 아니라 이 값으로 본다 */
  detail: Pick<PartnerProductionOverview, 'productionId' | 'events' | 'runningMinutes' | 'hasApprovalHistory' | 'saleReview'>;
  /** 서버 값이 바뀌었거나 바뀐 것을 알았다. 공연 상세를 새로 읽는다 */
  onSaved: () => void;
}

export function EditRoundTimes({ detail, onSaved }: EditRoundTimesProps) {
  const { events, hasApprovalHistory } = detail;
  const { isMember } = useAdminGate();
  const [isAdding, setIsAdding] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const rows = roundRowsOf(detail);
  const access: RoundAccess = { hasApprovalHistory, isSuspended: detail.saleReview === 'SUSPENDED', isMember };
  const isAdminOnly = hasApprovalHistory && isMember;
  const canAdd = !access.isSuspended && !isAdminOnly && events.length < ROUND_MAX;
  const startsReapproval = hasApprovalHistory && detail.saleReview === 'APPROVED';

  return (
    <section className="card pad-lg col" style={{ gap: 16 }} aria-labelledby="h-rounds">
      <div className="section-title">
        <div className="col" style={{ gap: 2 }}>
          <h2 id="h-rounds">회차</h2>
          <span className="t-xs muted">{events.length}개 · 시각은 모두 한국 시각(KST)입니다</span>
        </div>
        <button
          className="btn btn-outline btn-sm"
          type="button"
          disabled={!canAdd || isAdding}
          onClick={() => {
            setAdded([]);
            setIsAdding(true);
          }}
        >
          <i className="ic ic-plus" aria-hidden="true" />
          회차 더하기
        </button>
      </div>
      {isAdminOnly ? (
        <div className="banner banner-info" role="note">
          <i className="ic ic-lock" aria-hidden="true" />
          <div className="banner-body">판매 승인을 받은 공연의 회차는 파트너 관리자만 더하거나 고칠 수 있습니다</div>
        </div>
      ) : null}
      {hasApprovalHistory && !isAdminOnly && !access.isSuspended ? (
        <p className="t-sm muted">판매 승인을 받은 공연입니다. 회차를 더하거나 고치면 다시 승인을 받을 때까지 지금 공개된 내용으로 판매합니다. 취소나 연기는 회차 취소 화면에서 요청합니다</p>
      ) : null}
      {events.length === 0 ? <p className="t-sm muted">등록된 회차가 없습니다.</p> : null}
      {events.map((event, i) => {
        const no = i + 1;
        const row = rows[i]!;
        const lock = roundLock(event, access);
        const canDelete = canDeleteRound(event, access);
        if (lock) return <LockedRound key={event.eventId} no={no} row={row} lock={lock} canDelete={canDelete} onDeleted={onSaved} />;
        return <EditRound key={event.eventId} no={no} event={event} row={row} runningMinutes={detail.runningMinutes} hasApprovalHistory={hasApprovalHistory} startsReapproval={startsReapproval} canDelete={canDelete} onSaved={onSaved} />;
      })}
      {isAdding ? (
        <AddRound
          productionId={detail.productionId}
          like={events.at(-1)}
          runningMinutes={detail.runningMinutes}
          startsReapproval={startsReapproval}
          onAdded={(messages) => {
            setIsAdding(false);
            setAdded(messages);
            onSaved();
          }}
          onCancel={() => setIsAdding(false)}
        />
      ) : null}
      <div className="col t-sm" role="status" style={{ gap: 4 }}>
        {added.map((text) => (
          <span key={text}>{text}</span>
        ))}
      </div>
    </section>
  );
}

const LOCK_TEXT: Record<RoundLock, string | null> = {
  CANCELLED: '취소된 회차라 고칠 수 없습니다',
  SUSPENDED: '판매가 중지된 공연이라 고칠 수 없습니다',
  ADDED: '더한 뒤 승인을 기다리는 회차입니다. 고치려면 지우고 다시 더해 주세요',
  // 까닭은 목록 위 배너에 한 번만 적는다
  ADMIN_ONLY: null,
};

function LockedRound({ no, row, lock, canDelete, onDeleted }: { no: number; row: EditRoundRow; lock: RoundLock; canDelete: boolean; onDeleted: () => void }) {
  const headId = `e-r${no}-t`;
  const text = LOCK_TEXT[lock];
  return (
    <div className="col" role="group" aria-labelledby={headId} style={ROUND_BOX_STYLE}>
      <RoundHead id={headId} no={no} row={row} />
      {text ? <p className="t-sm muted">{text}</p> : null}
      <dl className="kv">
        <dt>공연 시작</dt>
        <dd>{row.startsText}</dd>
        <dt>공연 종료 예정</dt>
        <dd>{row.endsText}</dd>
        <dt>입장 시작</dt>
        <dd>{row.doorsText}</dd>
        <dt>오픈 시각</dt>
        <dd>{row.openText}</dd>
      </dl>
      {canDelete ? (
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <DeleteRound no={no} eventId={row.eventId} onDeleted={onDeleted} />
        </div>
      ) : null}
    </div>
  );
}
