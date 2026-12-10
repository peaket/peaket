// 문의 상세의 보이는 부분(SCR-056, d5 §5.30): 머리(상태·접수 번호·유형·접수 일시·관련 주문) → (분쟁) 기한 상자
// → 문의 기록(시간 순 ol) → 추가 문의 또는 닫힌 문의 안내. 미리보기와 실제 API 상세가 함께 쓴다.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { InquiryStatusBadge, type Inquiry, type InquiryMessage } from '@/entities/inquiry';

const H1 = 't-xl md:text-[32px] md:leading-[42px] md:tracking-[-0.01em]';
const DOT: Record<InquiryMessage['kind'], string> = { '내 문의': 'info', '진행 경과': 'warn', 답변: 'ok' };

export function BackLink() {
  return (
    <Link className="link-more" href="/help/inquiries" style={{ alignSelf: 'flex-start', minHeight: 32 }}>
      <i className="ic ic-chevron-left" aria-hidden="true" />내 문의 내역
    </Link>
  );
}

export interface InquiryDetailViewProps {
  q: Inquiry;
  /** 열린 문의의 추가 문의 입력(닫힌 문의에는 없다) */
  followUp?: ReactNode;
}

export function InquiryDetailView({ q, followUp }: InquiryDetailViewProps) {
  const open = q.status !== '닫힘';
  return (
    <div className="col mx-auto w-full gap-7 md:max-w-[640px] md:gap-8 lg:max-w-[720px]">
      <BackLink />
      <div className="col gap-3 md:gap-3.5">
        <div className="row wrap" style={{ gap: '6px 8px' }}>
          <InquiryStatusBadge status={q.status} />
          {q.newAnswer ? <span className="badge badge-solid">새 답변</span> : null}
          {q.status === '닫힘' && q.closedDate ? <span className="t-xs muted">{q.closedDate} 닫힘</span> : null}
        </div>
        <h1 className={H1}>{q.title}</h1>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-2 text-sm leading-5 md:gap-x-5 md:gap-y-2.5 md:rounded-(--r-xl) md:bg-(--surface-muted) md:px-5 md:py-4 lg:gap-x-6 lg:px-6 lg:py-[18px]">
          <dt className="muted">접수 번호</dt>
          <dd className="mono">{q.no}</dd>
          <dt className="muted">유형</dt>
          <dd>{q.type}</dd>
          <dt className="muted">접수</dt>
          <dd className="num">{q.submittedAt}</dd>
          <dt className="muted">관련 주문</dt>
          {q.order ? (
            <dd className="col gap-1 md:flex-row md:flex-wrap md:gap-x-3 md:gap-y-1">
              <span>
                {q.order.label}
                {q.order.bookingNo ? (
                  <>
                    {' '}
                    <span className="mono">{q.order.bookingNo}</span>
                  </>
                ) : null}
              </span>
              {/* 예매 확인서 = 예매·주문 내역의 주문 상세(SCR-055). API는 주문 id 대신 예매번호만 주므로 주문 목록으로 잇는다 */}
              <Link className="link-more" href={q.order.href ?? `/my/orders/${encodeURIComponent(q.order.id)}`} style={{ alignSelf: 'flex-start', minHeight: 32 }}>
                {q.order.kind === 'ticket' ? '예매 확인서 보기' : '주문 상세 보기'}
                <i className="ic ic-chevron-right" aria-hidden="true" />
              </Link>
            </dd>
          ) : (
            <dd>선택 안 함</dd>
          )}
        </dl>
        {q.dispute ? (
          <div className="banner banner-info" role="note" aria-label="처리 기한">
            <i className="ic ic-clock" aria-hidden="true" />
            <div className="banner-body">
              진행 경과 안내 기한 <span className="num">{q.dispute.progressDue}</span>(3영업일) · 결과 안내 기한 <span className="num">{q.dispute.resultDue}</span>(10영업일)
            </div>
          </div>
        ) : null}
      </div>

      <section className="col gap-3.5 md:gap-4" aria-labelledby="h-rec">
        <h2 className="t-lg" id="h-rec">
          문의 기록
        </h2>
        <ol className="timeline">
          {q.messages.map((m, i) => (
            <li key={m.id ?? `${m.kind}-${m.at}-${i}`} className="tl-item">
              <span className={`tl-dot ${DOT[m.kind]}`} aria-hidden="true" />
              <div className="col min-w-0 gap-1.5 lg:gap-2">
                <span className="row wrap" style={{ gap: '2px 8px' }}>
                  <span className="t-sm fw-b">{m.kind}</span>
                  {m.kind === '내 문의' ? (
                    <span className="t-xs muted num">{m.at}</span>
                  ) : (
                    <span className="t-xs muted">
                      피켓 고객센터 · <span className="num">{m.at}</span>
                    </span>
                  )}
                </span>
                <p className={m.kind === '답변' ? 'card t-sm' : 'card-flat t-sm'} style={{ padding: '12px 14px' }}>
                  {m.body}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {open ? (
        followUp
      ) : (
        <div className="card-flat col gap-3.5 p-4 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-4 md:p-6" role="note">
          <p className="row t-md fw-b" style={{ gap: 8, alignItems: 'flex-start' }}>
            <i className="ic ic-lock" aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
            닫힌 문의입니다. 더 궁금한 점은 새로 문의해 주세요
          </p>
          <Link className="btn btn-primary btn-lg btn-block md:w-auto" href="/help/inquiries/new">
            새로 문의하기
          </Link>
        </div>
      )}
    </div>
  );
}

/** 없는 문의와 남의 문의는 같은 화면(있는지 여부를 알리지 않는다) */
export function InquiryNotFound() {
  return (
    <div className="col gap-5 md:gap-6 lg:items-center">
      <BackLink />
      <div className="card state w-full gap-3 px-5 py-9 lg:w-[520px] lg:gap-3.5 lg:px-10 lg:py-11">
        <span className="state-icon h-14 w-14 lg:h-16 lg:w-16">
          <i className="ic ic-search" aria-hidden="true" />
        </span>
        <h1 className="t-lg lg:text-xl">문의를 찾을 수 없습니다</h1>
        <Link className="link-more" href="/help/inquiries" style={{ minHeight: 44 }}>
          내 문의 내역
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
