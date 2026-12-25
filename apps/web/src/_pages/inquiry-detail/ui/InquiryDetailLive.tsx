'use client';
// 문의 상세의 실제 화면(SCR-056): GET /v1/inquiries/{inquiryId}로 읽고, 열린 문의면 추가 문의를 POST …/messages로 보낸다.
// 401은 로그인, 404는 '문의를 찾을 수 없습니다'(없는 문의·남의 문의가 같다), 5xx·오프라인은 [다시 시도]다.
// 상세를 열면 서버가 본 시각을 남기므로 목록의 '새 답변'은 다음 조회에서 꺼진다.
import Link from 'next/link';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { inquiryProblem } from '@/entities/inquiry';
import { inquiryClosed, inquiryQuery, messageSent } from '@/entities/inquiry/browser';
import { WebQueryProvider } from '@/shared/api/query-client';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import { SubmittedToast } from './DetailClient';
import { InquiryDetailView, InquiryNotFound, BackLink } from './InquiryDetailView';
import { InquiryMessageForm } from './InquiryMessageForm';

export interface InquiryDetailLiveProps {
  id: string;
  /** 접수 직후(?submitted=1)이면 접수 번호를 토스트로 한 번 알린다 */
  submitted: boolean;
}

export function InquiryDetailLive(props: InquiryDetailLiveProps) {
  return (
    <WebQueryProvider>
      <Detail {...props} />
    </WebQueryProvider>
  );
}

type DetailProps = InquiryDetailLiveProps;

function Detail({ id, submitted }: DetailProps) {
  const client = useQueryClient();
  const { data: q, error, isFetching, refetch } = useQuery(inquiryQuery(id));
  /** 추가 문의를 보내다가 알게 된 것(로그인이 끝남·문의가 없어짐) */
  const [refusal, setRefusal] = useState<'auth' | 'not-found' | null>(null);
  const p = q || !error ? null : inquiryProblem(error, 'detail');
  const reason = refusal ?? p?.kind;

  if (reason === 'auth') {
    return (
      <p className="state">
        로그인한 뒤 다시 시도해 주세요.{' '}
        <Link href={loginHrefAfterRefresh(`/help/inquiries/${encodeURIComponent(id)}`)}>로그인</Link>
      </p>
    );
  }
  if (reason === 'not-found') return <InquiryNotFound />;
  if (!q) {
    if (isFetching || !p) return <PageLoadingSkeleton label="문의를 불러오는 중" lines={4} />;
    return (
      <div className="col gap-4">
        <BackLink />
        <p className="banner banner-warning" role="alert">
          {p.message}
        </p>
        {p.retry ? (
          <button className="btn btn-secondary btn-block" type="button" onClick={() => void refetch()}>
            다시 시도
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <>
      {submitted ? <SubmittedToast no={q.no} /> : null}
      <InquiryDetailView
        q={q}
        followUp={
          q.status === '닫힘' ? undefined : (
            <section className="col gap-3 md:rounded-(--r-xl) md:border md:border-(--border) md:bg-(--surface) md:p-6 lg:gap-3.5" aria-labelledby="h-more">
              <h2 className="t-lg" id="h-more">
                추가 문의
              </h2>
              <InquiryMessageForm id="q-more" inquiryId={id} onSent={(message) => void messageSent(client, id, message)} onClosed={() => void inquiryClosed(client, id)} onGone={() => setRefusal('not-found')} onAuth={() => setRefusal('auth')} />
            </section>
          )
        }
      />
    </>
  );
}
