'use client';
// SCR-044 회차 취소·연기 요청 실제 화면(d5 §6.12, transfer-refund §5, BAT-421).
// 공연·회차는 공연 머리와 함께 한 번 읽고, 요청은 POST /v1/partner/events/{eventId}/cancellation(멱등키)로 보낸다.
// 상태는 GET 같은 경로로 읽어 판정 대기 → 재판정 대기 → 확정 대기 → 확정·진행 → 일시정지 → 완료/반려를 그린다.
// 이 파일은 회차 고르기와 읽기·배치만 한다. 입력과 전송은 use-cancellation-request가, 상태 그리기는 CancellationStatus가 갖는다.
// 요청은 파트너 관리자만 한다. 역할은 셸이 읽은 내 세션에서 오고, 모를 때 서버가 403으로 거절하면 이 방문 동안 버튼을 끈다(ADR-0508).
import { useMemo, useState } from 'react';
import { Select } from '@peaket/ds/Select';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PartnerHomeEvent } from '@/shared/api/partner-live';
import { cancellationQuery } from '@/shared/api/queries/events';
import { asyncReadOf, ErrorCard, RefreshError } from '@/shared/ui/Async';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { LiveEventFrame, useProductionDetail } from '@/widgets/event-context';
import { kstText, startRoundOf } from '../model/live';
import { useCancellationRequest } from '../model/use-cancellation-request';
import { CancellationStatus } from './CancellationStatus';
import { ConfirmRequestDialog } from './ConfirmRequestDialog';
import { RequestForm } from './RequestForm';

const REQUEST_ADMIN_REASON = '회차 취소·연기 요청은 파트너 관리자만 할 수 있습니다';

export interface LiveCancellationRequestProps {
  productionId: string;
  /** 주소의 ?round= 값 그대로 */
  round?: string;
}

export function LiveCancellationRequest({ productionId, round }: LiveCancellationRequestProps) {
  const production = useProductionDetail(productionId);
  return (
    <LiveEventFrame productionId={productionId} production={production} current="cancellation" hasRetry={false}>
      {production.status === 'loading' ? <p className="t-sm muted">공연과 회차를 불러오는 중…</p> : null}
      {production.status === 'error' ? (
        <ErrorCard title="공연과 회차를 불러오지 못했습니다" error={production.error} onRetry={production.reload} fallback="잠시 뒤 다시 불러와 주세요." />
      ) : null}
      {production.status === 'ready' ? <CancellationRequest events={production.data.events} round={round} /> : null}
    </LiveEventFrame>
  );
}

interface CancellationRequestProps {
  events: readonly PartnerHomeEvent[];
  round?: string;
}

function CancellationRequest({ events, round }: CancellationRequestProps) {
  /** 사람이 고른 회차와 그때의 ?round=. 주소가 다른 회차로 바뀌면(이 화면에서 다른 회차의 알림을 누름) 고른 것을 버리고 주소를 따른다 */
  const [picked, setPicked] = useState<{ eventId: string; round: string | undefined } | null>(null);
  const rounds = useMemo(() => [...events].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)), [events]);
  const selectedEventId = picked !== null && picked.round === round ? picked.eventId : startRoundOf(rounds, round);
  const current = rounds.find((r) => r.eventId === selectedEventId) ?? null;

  // 회차마다 질의가 달라, 회차를 바꾸면 앞 회차의 상태는 바로 사라지고 늦은 답은 버려진다
  const queryClient = useQueryClient();
  const statusQuery = cancellationQuery(selectedEventId);
  const statusRead = asyncReadOf(useQuery({ ...statusQuery, enabled: current !== null }));
  const status = statusRead.data;
  const hasNoRequest = current === null || (statusRead.status === 'ready' && status === null);

  const request = useCancellationRequest(current, () => void queryClient.invalidateQueries({ queryKey: statusQuery.queryKey }));
  const { form, fieldError, notice, isMember, busy, confirmOpen } = request;

  return (
    <section className="col" style={{ gap: 16 }} aria-labelledby="cx-live-h">
      <h2 className="t-lg" id="cx-live-h">
        회차 취소·연기 요청
      </h2>

      {notice ? (
        <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-warning'}`} role={notice.tone === 'ok' ? 'status' : 'alert'}>
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}
      {isMember ? (
        <div className="banner banner-warning" role="note">
          <div className="banner-body">
            <span className="banner-title">요청 권한 없음</span>
            {REQUEST_ADMIN_REASON}
          </div>
        </div>
      ) : null}

      <BigScreenNotice title="취소·연기 요청 보내기는 태블릿이나 데스크톱에서 합니다" body="휴대폰에서는 요청 상태와 환불 진행률을 봅니다" />
      <RequestForm
        roundSelect={
          <Select
            id="cx-round-live"
            label="회차 (필수)"
            fieldClassName="lg:col-span-4"
            value={selectedEventId}
            onChange={(e) => setPicked({ eventId: e.target.value, round })}
            options={rounds.map((r) => ({ value: r.eventId, label: `${kstText(r.startsAt)}${r.status === 'CANCELLED' ? ' · 취소됨' : ''}` }))}
            error={fieldError?.field === 'round' ? fieldError.message : undefined}
            hint="종료된 회차는 요청할 수 없습니다"
          />
        }
        form={form}
        onChange={request.change}
        fieldError={fieldError}
        isSubmitDisabled={!isMember && (busy || !current)}
        submitBlockedReason={isMember ? REQUEST_ADMIN_REASON : undefined}
        onSubmit={request.openConfirm}
      />

      {current !== null && statusRead.status === 'loading' ? <p className="t-sm muted">요청 상태를 불러오는 중…</p> : null}
      {statusRead.status === 'error' ? (
        <ErrorCard title="요청 상태를 불러오지 못했습니다" error={statusRead.error} onRetry={statusRead.reload} fallback="잠시 뒤 다시 불러와 주세요." />
      ) : null}
      {hasNoRequest ? <p className="t-sm muted">이 회차에는 아직 요청이 없습니다.</p> : null}
      <RefreshError read={statusRead} title="요청 상태를 다시 불러오지 못했습니다" />
      {status ? <CancellationStatus status={status} startsAt={current?.startsAt} /> : null}

      {confirmOpen && current ? <ConfirmRequestDialog startsAt={current.startsAt} form={form} busy={busy} onClose={request.closeConfirm} onSend={() => void request.send()} /> : null}
    </section>
  );
}
