// SCR-056 문의 상세(/help/inquiries/[id], d5 §5.30, 캔버스 보드 SCR-056-m·t·d의 '문의 상세'·'접수 완료'·'분쟁 문의 상세'·'닫힌 문의'·'문의를 찾을 수 없음').
// 실제 경로는 InquiryDetailLive가 GET /v1/inquiries/{inquiryId}로 읽고 추가 문의를 POST …/messages로 보낸다.
// inq- 예시와 ?state=만 퍼블리싱 보드(목업)다. ?submitted=1은 막 접수한 직후(토스트)다.
// 로그인 화면이다(비로그인이면 SCR-004를 거쳐 돌아온다 — 실제 경로의 401은 상세가 로그인 안내를 보인다).
import { resolvePreviewState, resolvePreviewTheme } from '@peaket/ds/Preview';
import { DEMO_DISPUTE_INQUIRY_ID, DEMO_INQUIRY_ID, getInquiry, type Inquiry } from '@/entities/inquiry';
import { SCR056_DETAIL_STATES, type Scr056DetailState } from '@/shared/config/screens.discovery';
import { firstParam, type PageProps } from '@/shared/lib/page-props';
import { PreviewSwitcher } from '@/shared/ui/PreviewSwitcher';
import { AppShell } from '@/widgets/app-shell';
import { FollowUpForm, SubmittedToast } from './DetailClient';
import { InquiryDetailLiveLoader } from './InquiryDetailLiveLoader';
import { InquiryDetailView, InquiryNotFound } from './InquiryDetailView';

type Props = PageProps<{ id: string }>;

const WRAP = 'mx-auto w-full max-w-[1040px] px-4 pt-5 pb-10 md:px-6 md:pt-6 md:pb-12 lg:px-8 lg:pt-10 lg:pb-16';

function fallbackState(found: Inquiry | undefined, submitted: boolean): Scr056DetailState {
  if (!found) return '문의를 찾을 수 없음';
  if (submitted) return '접수 완료';
  if (found.dispute) return '분쟁 문의 상세';
  if (found.status === '닫힘') return '닫힌 문의';
  return '문의 상세';
}

/** 상태에 맞춰 그릴 문의(보드 예시: 일반은 inq-0001, 분쟁은 inq-0002) */
function viewInquiry(state: Scr056DetailState, found: Inquiry | undefined): Inquiry | null {
  if (state === '문의를 찾을 수 없음') return null;
  if (state === '분쟁 문의 상세') return found?.dispute ? found : (getInquiry(DEMO_DISPUTE_INQUIRY_ID) ?? null);
  const base = found && !found.dispute ? found : getInquiry(DEMO_INQUIRY_ID);
  if (!base) return null;
  if (state === '접수 완료') return { ...base, status: '접수됨', newAnswer: false, answeredDate: undefined, messages: base.messages.slice(0, 1) };
  if (state === '닫힌 문의') return { ...base, status: '닫힘', closedDate: base.closedDate ?? '10/29(목)' };
  return base;
}

export async function InquiryDetailPage({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
  const rawState = firstParam(sp, 'state');
  const mock = getInquiry(id);
  const preview = mock !== undefined || (rawState !== undefined && (SCR056_DETAIL_STATES as readonly string[]).includes(rawState));
  const dark = resolvePreviewTheme(sp) === 'dark';
  const submitted = firstParam(sp, 'submitted') === '1';

  if (!preview) {
    return (
      <AppShell variant="default" dark={dark}>
        <main className="page-main" id="main" tabIndex={-1}>
          <div className={WRAP}>
            <InquiryDetailLiveLoader id={id} submitted={submitted} />
          </div>
        </main>
      </AppShell>
    );
  }

  const state = resolvePreviewState(sp, SCR056_DETAIL_STATES, fallbackState(mock, submitted));
  const q = viewInquiry(state, mock);

  return (
    <AppShell variant="default" dark={dark}>
      <main className="page-main" id="main" tabIndex={-1}>
        <div className={WRAP}>{q ? <InquiryDetailView q={q} followUp={<FollowUpForm id="q-more" />} /> : <InquiryNotFound />}</div>
      </main>
      {state === '접수 완료' && q ? <SubmittedToast no={q.no} /> : null}
      <PreviewSwitcher path={`/help/inquiries/${id}`} states={SCR056_DETAIL_STATES} current={state} keep={{ theme: dark ? 'dark' : undefined }} />
    </AppShell>
  );
}
