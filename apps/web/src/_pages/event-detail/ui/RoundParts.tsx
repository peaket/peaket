'use client';
// SCR-002 본문 가운데 회차 값을 그리는 조각(ADR-0500): 정렬 방식 안내, 판매 조건 카드, 순번 증명 링크.
// 회차를 그 자리에서 바꾸면 이 조각만 다시 그린다. 공연 값(소개·후기·장소)은 서버 화면 그대로다.
import Link from 'next/link';
import { AUTO_SEAT_NOTE, SORT_NOTICE } from '../model/content';
import { DetailModalTrigger } from './DetailModals';
import { useSelectedRound } from './round-context';

function useDetail() {
  const round = useSelectedRound();
  if (!round) throw new Error('고른 회차가 없다(SelectedRoundProvider 밖)');
  return round.detail;
}

/** 공연 정보 섹션의 정렬 방식 안내(회차마다 정렬·좌석 방식이 다를 수 있다) */
export function RoundSortNotice() {
  const d = useDetail();
  const sort = SORT_NOTICE[d.sortMode];
  return (
    <div className="banner banner-info">
      <i className="ic ic-info" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">{sort.title}</span>
        <p>{sort.body}</p>
        {sort.steps ? (
          <dl className="mt-2 grid grid-cols-[minmax(64px,max-content)_minmax(0,1fr)] gap-x-2 gap-y-2">
            {sort.steps.map((x) => (
              <div key={x.when} className="contents">
                <dt className="fw-b">{x.when}</dt>
                <dd>{x.text}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {d.seatMode === 'AUTO' ? <p className="mt-2">{AUTO_SEAT_NOTE}.</p> : null}
      </div>
    </div>
  );
}

/** 판매 조건 카드: 1인 1순번·매수·재입장, 이 회차의 양도 마감, 취소 */
export function RoundSaleConditions() {
  const d = useDetail();
  return (
    <div className="card col gap-4 p-4 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] md:gap-6 md:p-5">
      <ul className="grid grid-cols-3 content-start gap-2">
        {[
          { icon: 'ic-user', text: '1인 1순번' },
          { icon: 'ic-ticket', text: `1인 ${d.perPersonLimit}매` },
          { icon: 'ic-ban', text: d.reentryAllowed ? '재입장 가능' : '재입장 불가' },
        ].map((t) => (
          <li key={t.text} className="card-flat col items-center gap-1.5 px-1 py-3.5 text-center lg:py-4">
            <i className={`ic ${t.icon}`} aria-hidden="true" />
            <span className="t-sm fw-b">{t.text}</span>
          </li>
        ))}
      </ul>
      <dl className="col" style={{ gap: 12 }}>
        <div className="col" style={{ gap: 2 }}>
          <dt className="t-sm fw-b">양도 마감</dt>
          <dd className="t-sm muted">
            공연 시작 2시간 전과 입장 시작 중 이른 때 · 이 회차는 <span className="num">{d.transferDeadlineText}</span>
          </dd>
        </div>
        <div className="col" style={{ gap: 2 }}>
          <dt className="t-sm fw-b">취소</dt>
          <dd className="t-sm muted">
            공연일까지 10일이 남지 않은 때 취소하면 기준에 따른 공제 후 환불{' '}
            <DetailModalTrigger modal="refund" className="link-more" style={{ border: 0, background: 'transparent', padding: 0, cursor: 'pointer' }}>
              자세히
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </DetailModalTrigger>
          </dd>
        </div>
      </dl>
    </div>
  );
}

/** 이 회차의 순번 증명 화면 링크 */
export function ShuffleProofLink() {
  const d = useDetail();
  return (
    <Link className="li border-t border-(--border) text-(--text) md:items-start md:rounded-(--r-xl) md:border md:p-[18px]" href={`/events/${d.eventId}/shuffle-proof`}>
      <i className="ic ic-shield ic-24" aria-hidden="true" style={{ color: 'var(--link)' }} />
      <span className="col grow" style={{ gap: 2 }}>
        <span className="li-title md:font-bold">순번, 공정하게 정해졌나요?</span>
        <span className="li-sub md:text-sm md:leading-[19px]">순번을 피켓이 마음대로 정하지 않았는지 버튼 하나로 확인할 수 있습니다</span>
      </span>
      <i className="ic ic-chevron-right" aria-hidden="true" />
    </Link>
  );
}
