'use client';
// 문의 상세의 실제 화면(SCR-056): GET /v1/inquiries/{inquiryId}로 읽고, 열린 문의면 추가 문의를 POST …/messages로 보낸다.
// 401은 로그인, 404는 '문의를 찾을 수 없습니다'(없는 문의·남의 문의가 같다), 5xx·오프라인은 [다시 시도]다.
// 상세를 열면 서버가 본 시각을 남기므로 목록의 '새 답변'은 다음 조회에서 꺼진다.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { inquiryProblem, type Inquiry, type InquiryMessage } from '@/entities/inquiry';
import { fetchInquiryDetail } from '@/entities/inquiry/browser';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import { SubmittedToast } from './DetailClient';
import { InquiryDetailView, InquiryNotFound, BackLink } from './InquiryDetailView';
import { InquiryMessageForm } from './InquiryMessageForm';

type Load =
  | { kind: 'loading' }
  | { kind: 'login' }
  | { kind: 'not-found' }
  | { kind: 'error'; text: string; retry: boolean }
  | { kind: 'ready'; q: Inquiry };

export interface InquiryDetailLiveProps {
  id: string;
  /** 접수 직후(?submitted=1)이면 접수 번호를 토스트로 한 번 알린다 */
  submitted: boolean;
}

export function InquiryDetailLive({ id, submitted }: InquiryDetailLiveProps) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });

  const fetchDetail = useCallback(async () => {
    setLoad({ kind: 'loading' });
    try {
      const q = await fetchInquiryDetail(id);
      setLoad({ kind: 'ready', q });
    } catch (e) {
      const p = inquiryProblem(e, 'detail');
      if (p.kind === 'auth') setLoad({ kind: 'login' });
      else if (p.kind === 'not-found') setLoad({ kind: 'not-found' });
      else setLoad({ kind: 'error', text: p.message, retry: p.retry });
    }
  }, [id]);

  useEffect(() => {
    void fetchDetail();
  }, [fetchDetail]);

  const sent = useCallback((message: InquiryMessage) => {
    setLoad((prev) =>
      prev.kind === 'ready'
        ? { kind: 'ready', q: { ...prev.q, status: '처리 중' as const, newAnswer: false, messages: [...prev.q.messages, message] } }
        : prev,
    );
  }, []);
  const closed = useCallback(() => {
    setLoad((prev) => (prev.kind === 'ready' ? { kind: 'ready', q: { ...prev.q, status: '닫힘' as const, newAnswer: false } } : prev));
  }, []);
  const auth = useCallback(() => setLoad({ kind: 'login' }), []);
  const gone = useCallback(() => setLoad({ kind: 'not-found' }), []);

  if (load.kind === 'loading') return <PageLoadingSkeleton label="문의를 불러오는 중" lines={4} />;
  if (load.kind === 'login') {
    return (
      <p className="state">
        로그인한 뒤 다시 시도해 주세요.{' '}
        <Link href={loginHrefAfterRefresh(`/help/inquiries/${encodeURIComponent(id)}`)}>로그인</Link>
      </p>
    );
  }
  if (load.kind === 'not-found') return <InquiryNotFound />;
  if (load.kind === 'error') {
    return (
      <div className="col gap-4">
        <BackLink />
        <p className="banner banner-warning" role="alert">
          {load.text}
        </p>
        {load.retry ? (
          <button className="btn btn-secondary btn-block" type="button" onClick={() => void fetchDetail()}>
            다시 시도
          </button>
        ) : null}
      </div>
    );
  }

  const q = load.q;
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
              <InquiryMessageForm id="q-more" inquiryId={id} onSent={sent} onClosed={closed} onGone={gone} onAuth={auth} />
            </section>
          )
        }
      />
    </>
  );
}
