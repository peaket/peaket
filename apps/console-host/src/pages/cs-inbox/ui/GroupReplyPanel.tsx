// SCR-045 몰린 문의 묶어 답하기(d5 §7.6, ADR-0709). 같은 회차나 같은 유형의 답 없는 문의를 골라 같은 글로 답한다.
import { useId } from 'react';
import { Link } from 'react-router';
import type { UnansweredInquiry } from '@peaket/api-client/model';
import { EventField } from '@/features/event-picker';
import { useLayout } from '@/shared/lib/layout';
import { categoryText } from '../model/case-text';
import { CATEGORY_CHOICES, REPLY_FRAME } from '../model/group-reply';
import { replyLength, REPLY_MAX } from '../model/inquiry-reply';
import { kstText } from '../model/live';
import { type GroupFilter, type GroupReplyDesk, useGroupReply } from '../model/use-group-reply';
import { DeskNoticeBanner } from './DeskNoticeBanner';

export interface GroupReplyPanelProps {
  role: string;
}

/** 답변은 CS 담당자가 넓은 화면에서만 보낸다(d5 §3.9) */
export function GroupReplyPanel({ role }: GroupReplyPanelProps) {
  const isPhone = useLayout() === 'phone';
  return isPhone || role !== 'cs_agent' ? null : <GroupReplyDeskView />;
}

function GroupReplyDeskView() {
  const desk = useGroupReply();
  const { filter, setFilter, isFiltered, list, items, batch, notice } = desk;
  return (
    <section className="widget" aria-labelledby="h-group-reply">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-group-reply">
          몰린 문의 묶어 답하기
        </h2>
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        <p className="t-sm muted">같은 회차나 같은 유형에서 아직 답하지 않은 문의를 골라 같은 답변을 한 번에 보냅니다. 받는 분에게는 본인에게 온 답변으로만 보입니다.</p>
        <FilterFields filter={filter} isDisabled={batch !== null} onFilter={setFilter} />
        {isFiltered && list.isPending ? <p className="t-sm muted">불러오는 중…</p> : null}
        {list.isError ? (
          <div className="banner banner-warning" role="alert">
            <div className="banner-body">
              문의를 불러오지 못했습니다.{' '}
              <button className="btn btn-outline btn-sm" type="button" onClick={() => void list.refetch()}>
                다시 시도
              </button>
            </div>
          </div>
        ) : null}
        {isFiltered && list.isSuccess && items.length === 0 ? <p className="t-sm muted">답을 기다리는 문의가 없습니다.</p> : null}
        {items.length > 0 ? (
          <>
            <InquiryTable desk={desk} />
            <GroupReplyForm desk={desk} />
          </>
        ) : null}
        {notice ? <DeskNoticeBanner notice={notice} /> : null}
      </div>
    </section>
  );
}

interface FilterFieldsProps {
  filter: GroupFilter;
  isDisabled: boolean;
  onFilter(next: GroupFilter): void;
}

function FilterFields({ filter, isDisabled, onFilter }: FilterFieldsProps) {
  return (
    <div className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
      <label className="field">
        <span className="label">문의 유형</span>
        <select className="input" value={filter.category} disabled={isDisabled} onChange={(e) => onFilter({ ...filter, category: e.currentTarget.value as GroupFilter['category'] })}>
          <option value="">모든 유형</option>
          {CATEGORY_CHOICES.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <EventField label="예매한 회차" value={filter.eventId} placeholder="모든 회차" isDisabled={isDisabled} onChange={(eventId) => onFilter({ ...filter, eventId })} />
      {filter.eventId ? (
        <button className="btn btn-outline btn-sm" type="button" disabled={isDisabled} onClick={() => onFilter({ ...filter, eventId: '' })}>
          회차 지우기
        </button>
      ) : null}
    </div>
  );
}

function InquiryTable({ desk }: { desk: GroupReplyDesk }) {
  const { items, chosen, toggle, toggleAll, batch, list } = desk;
  return (
    <>
      <div className="table-wrap">
        <table className="table dense">
          <caption className="sr-only">답을 기다리는 문의. 오래 기다린 차례입니다</caption>
          <thead>
            <tr>
              <th scope="col">
                <input className="cb" type="checkbox" aria-label="보이는 문의 모두 고르기" checked={chosen.length === items.length} disabled={batch !== null} onChange={toggleAll} />
              </th>
              <th scope="col">제목</th>
              <th scope="col">유형</th>
              <th scope="col">접수</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <InquiryRow key={i.caseId} inquiry={i} isPicked={chosen.includes(i.caseId)} isDisabled={batch !== null} onToggle={() => toggle(i.caseId)} />
            ))}
          </tbody>
        </table>
      </div>
      {list.data?.hasMore ? <p className="t-xs muted">오래 기다린 50건까지 보입니다. 이 문의들에 답하면 다음 문의가 이어서 나옵니다.</p> : null}
    </>
  );
}

interface InquiryRowProps {
  inquiry: UnansweredInquiry;
  isPicked: boolean;
  isDisabled: boolean;
  onToggle(): void;
}

function InquiryRow({ inquiry: { caseId, number, category, title, createdAt, isFollowUp }, isPicked, isDisabled, onToggle }: InquiryRowProps) {
  return (
    <tr>
      <td>
        <input className="cb" type="checkbox" aria-label={`${title} 고르기`} checked={isPicked} disabled={isDisabled} onChange={onToggle} />
      </td>
      <td>
        <Link to={`/cs/inbox/${caseId}`}>{title}</Link> <span className="t-xs muted">{number}</span>
        {isFollowUp ? <span className="badge">다시 물음</span> : null}
      </td>
      <td>{categoryText({ kind: 'INQUIRY', category })}</td>
      <td>{kstText(createdAt)}</td>
    </tr>
  );
}

function GroupReplyForm({ desk }: { desk: GroupReplyDesk }) {
  const { chosen, body, setBody, batch, failedCount, isSending, review, giveUp, send } = desk;
  const hintId = useId();
  return (
    <>
      <label className="field">
        <span className="label">고른 분들께 보낼 답변</span>
        <textarea className="textarea" rows={7} value={body} disabled={batch !== null} aria-describedby={hintId} onChange={(e) => setBody(e.currentTarget.value)} />
      </label>
      <p className="t-xs muted" id={hintId}>
        {replyLength(body).toLocaleString('ko-KR')} / {REPLY_MAX.toLocaleString('ko-KR')}자 · 모두에게 같은 글이 갑니다. 한 분의 이름이나 예매 내용은 적지 마세요.
      </p>
      {batch === null ? (
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn btn-primary btn-sm" type="button" onClick={review}>
            {`고른 ${chosen.length}건에 답변하기`}
          </button>
          {body.trim() === '' ? (
            <button className="btn btn-outline btn-sm" type="button" onClick={() => setBody(REPLY_FRAME)}>
              인사말 넣기
            </button>
          ) : null}
        </div>
      ) : (
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }} role="group" aria-label="보내기 확인">
          {failedCount === 0 ? <span className="t-sm fw-b">{`${batch.caseIds.length}건에 보냅니다. 보내면 바로 알림이 가고 고칠 수 없습니다.`}</span> : null}
          <button className="btn btn-primary btn-sm" type="button" disabled={isSending} onClick={() => void send()}>
            {isSending ? '보내는 중…' : failedCount > 0 ? `못 보낸 ${failedCount}건 다시 보내기` : '보내기'}
          </button>
          <button className="btn btn-outline btn-sm" type="button" disabled={isSending} onClick={giveUp}>
            {failedCount > 0 ? '그만두기' : '돌아가서 고치기'}
          </button>
        </div>
      )}
    </>
  );
}
