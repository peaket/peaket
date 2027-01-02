'use client';
// SCR-056 문의하기의 실제 화면(d5 §5.30): 유형 12개·관련 주문(내 주문)·제목·내용을 POST /v1/inquiries로 보낸다.
// 성공하면 응답의 inquiryId(없으면 Location)로 상세에 가고, 상세가 접수 번호를 읽어 토스트를 띄운다(?submitted=1).
// 400·422는 길이·업무 규칙, 429는 하루 한도, 503은 관련 주문 확인 불가, 401은 로그인으로 안내한다.
// 입력은 화면에만 둔다(브라우저 저장소에 남기지 않는다, asvs 14.3.3).
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FormErrorSummary } from '@peaket/ds/FormErrorSummary';
import { MenuSelect } from '@peaket/ds/MenuSelect';
import { TextArea } from '@peaket/ds/TextArea';
import { TextField } from '@peaket/ds/TextField';
import { WebShellModal, webModalButtonClass } from '@peaket/ds/WebShell';
import {
  createdInquiryHref,
  INQUIRY_TYPES,
  inquiryCreateBodyOf,
  inquiryProblem,
  inquiryTypeNotice,
  type InquiryType,
} from '@/entities/inquiry';
import { createInquiryOnServer, inquiryListsChanged } from '@/entities/inquiry/browser';
import { useMyOrders } from '@/entities/order/browser';
import { WebQueryProvider } from '@/shared/api/query-client';
import { isUnauthorizedError } from '@/shared/api/refresh';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { findAccountNumbers, maskAccountNumbers } from '../model/account';
import { BODY_MAX, initialLiveDraft, validateDraft, type InquiryDraft, type InquiryErrors } from '../model/form';
import { orderOptionsOf, type InquiryOrderOption } from '../model/orders';

const FIELD_IDS = { type: 'q-type', title: 'q-title', body: 'q-body' } as const;
const LOGIN_NEXT = '/help/inquiries/new';

interface Banner {
  text: string;
  tone: 'danger' | 'warning';
}

export function InquiryFormLive() {
  return (
    <WebQueryProvider>
      <InquiryForm />
    </WebQueryProvider>
  );
}

function InquiryForm() {
  const router = useRouter();
  const client = useQueryClient();
  const [draft, setDraft] = useState<InquiryDraft>(initialLiveDraft);
  const [errors, setErrors] = useState<InquiryErrors>({});
  const [submitCount, setSubmitCount] = useState(0);
  const [acctOpen, setAcctOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [limited, setLimited] = useState(false);
  const [login, setLogin] = useState(false);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [orderError, setOrderError] = useState<string | undefined>();
  const [acceptedWithoutTarget, setAcceptedWithoutTarget] = useState(false);
  const orders = useMyOrders();
  const orderChoices = orderOptionsOf([...(orders.ticket ?? [])], [...(orders.goods ?? [])]);
  const isSignedOut = login || isUnauthorizedError(orders.error);
  const lastAttempt = useRef<{ key: string; fingerprint: string } | null>(null);

  const set = (k: keyof InquiryDraft) => (v: string) => {
    if (k === 'orderId') setOrderError(undefined);
    setDraft((d) => ({ ...d, [k]: v }));
  };

  const showProblem = (e: unknown) => {
    const p = inquiryProblem(e, 'create');
    if (p.kind === 'auth') {
      setLogin(true);
      return;
    }
    if (p.kind === 'limit') {
      setLimited(true);
      return;
    }
    if (p.field === 'title' || p.field === 'body') {
      setErrors((prev) => ({ ...prev, [p.field!]: p.message }));
      setSubmitCount((n) => n + 1);
      return;
    }
    if (p.field === 'order') {
      setDraft((d) => ({ ...d, orderId: '' }));
      setOrderError(p.message);
      return;
    }
    setBanner({ text: p.message, tone: p.retry ? 'warning' : 'danger' });
  };

  const send = async (body: string) => {
    setDraft((d) => ({ ...d, body }));
    setAcctOpen(false);
    setBanner(null);
    setLimited(false);
    setAcceptedWithoutTarget(false);
    const payload = inquiryCreateBodyOf({ ...draft, body });
    if (payload === null) {
      setErrors((prev) => ({ ...prev, type: '문의 유형을 골라 주세요' }));
      setSubmitCount((n) => n + 1);
      return;
    }
    // 같은 요청을 다시 보내면 같은 멱등 키를 쓴다(응답을 못 받고 다시 눌러도 한 번만 접수).
    // 유형·제목·내용·관련 주문 가운데 하나라도 바뀌면 새 키다(다른 본문에 옛 키를 쓰면 422 idempotency-key-reused).
    const fingerprint = JSON.stringify(payload);
    const previous = lastAttempt.current;
    const key = previous !== null && previous.fingerprint === fingerprint ? previous.key : crypto.randomUUID();
    lastAttempt.current = { key, fingerprint };
    setBusy(true);
    try {
      const created = await createInquiryOnServer(payload, key);
      lastAttempt.current = null;
      void inquiryListsChanged(client);
      const href = createdInquiryHref(created);
      if (href === null) {
        // 서버는 접수했지만 상세 주소를 만들 수 없다. 다시 보내지 말고 목록에서 확인하게 한다
        setAcceptedWithoutTarget(true);
        setBusy(false);
        return;
      }
      // 상세 화면이 뜰 때까지 접수하는 중으로 둔다. 풀면 그사이 한 번 더 눌러 같은 문의가 둘 접수된다
      router.push(`${href}?submitted=1`);
    } catch (e) {
      showProblem(e);
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // 상세 주소를 만들지 못했지만 접수는 된 경우, 다시 보내면 중복 접수가 된다
    if (busy || limited || acceptedWithoutTarget) return;
    const next = validateDraft(draft);
    setErrors(next);
    if (Object.keys(next).length > 0) {
      setSubmitCount((n) => n + 1);
      return;
    }
    if (findAccountNumbers(draft.body).length > 0) {
      setAcctOpen(true);
      return;
    }
    void send(draft.body);
  };

  const typeNotice = inquiryTypeNotice(draft.type as InquiryType | '');
  const summary = (['type', 'title', 'body'] as const)
    .filter((k) => errors[k])
    .map((k) => ({ fieldId: FIELD_IDS[k], message: errors[k]! }));
  const orderOptions: readonly InquiryOrderOption[] = [{ value: '', label: '선택 안 함' }, ...orderChoices];

  const ordersNote = orders.isPending
    ? undefined
    : !orders.error
      ? orderChoices.length === 0
        ? '관련 주문이 없습니다. 선택하지 않고 접수할 수 있습니다'
        : undefined
      : isSignedOut
        ? undefined
        : '관련 주문을 불러오지 못했습니다. 선택하지 않고 접수할 수 있습니다';

  return (
    <>
      {isSignedOut ? (
        <div className="banner banner-warning" role="alert">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">
            로그인한 뒤 다시 시도해 주세요.{' '}
            <Link className="link-more" href={loginHrefAfterRefresh(LOGIN_NEXT)} style={{ alignSelf: 'flex-start' }}>
              로그인
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}
      {limited ? (
        <div className="banner banner-warning" role="alert" id="q-limit">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body col" style={{ gap: 6 }}>
            오늘은 더 접수할 수 없습니다. 급한 일이면 내 문의 내역의 진행 중인 문의에 추가로 적어 주세요
            <Link className="link-more" href="/help/inquiries" style={{ alignSelf: 'flex-start' }}>
              내 문의 내역
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}
      {acceptedWithoutTarget ? (
        <div className="banner banner-info" role="status">
          <i className="ic ic-info" aria-hidden="true" />
          <div className="banner-body">
            문의는 접수되었습니다. 접수한 문의는{' '}
            <Link className="link-more" href="/help/inquiries">
              내 문의 내역
            </Link>
            에서 확인해 주세요
          </div>
        </div>
      ) : null}
      {banner ? (
        <div className={`banner ${banner.tone === 'danger' ? 'banner-danger' : 'banner-warning'}`} role="alert">
          <i className={banner.tone === 'danger' ? 'ic ic-alert-circle' : 'ic ic-alert'} aria-hidden="true" />
          <div className="banner-body">{banner.text}</div>
        </div>
      ) : null}
      {summary.length > 0 ? <FormErrorSummary key={submitCount} errors={summary} focusFirst={submitCount > 0} /> : null}

      <form className="col gap-5 md:gap-[22px]" aria-label="문의 내용" noValidate onSubmit={onSubmit}>
        <div className="col gap-5 md:grid md:grid-cols-2 md:items-start md:gap-4 lg:flex lg:flex-col lg:gap-[22px]">
          <MenuSelect
            id={FIELD_IDS.type}
            label="문의 유형"
            requiredMark
            placeholder="골라 주세요"
            options={INQUIRY_TYPES.map((t) => ({ value: t, label: t }))}
            value={draft.type}
            onChange={(e) => set('type')(e.target.value)}
            error={errors.type}
            className="lg:max-w-[360px]"
          />
          <div className="col gap-1.5">
            <MenuSelect
              id="q-order"
              label="관련 주문"
              optional
              options={orderOptions}
              value={draft.orderId}
              onChange={(e) => set('orderId')(e.target.value)}
              error={orderError}
            />
            {orders.isPending ? <p className="t-xs muted">관련 주문을 불러오는 중입니다</p> : null}
            {ordersNote !== undefined ? (
              <p className="t-xs muted" role="status">
                {ordersNote}
              </p>
            ) : null}
          </div>
        </div>
        <TextField
          id={FIELD_IDS.title}
          label="제목"
          requiredMark
          hint="5~50자"
          value={draft.title}
          onChange={(e) => set('title')(e.target.value)}
          error={errors.title}
        />
        {/* 고른 유형의 안내(외부 되팔이 게시물 신고: 공개 게시물만, 접수만 확인, d5 §5.30, ADR-0173 결정 9). 내용 칸 위 */}
        {typeNotice ? (
          <div className="banner banner-info" role="note" id="q-type-note">
            <i className="ic ic-info" aria-hidden="true" />
            <div className="banner-body">{typeNotice}</div>
          </div>
        ) : null}
        <TextArea
          id={FIELD_IDS.body}
          label="내용"
          requiredMark
          hint="건강 정보 같은 민감한 내용과 계좌번호는 적지 않아도 됩니다. 필요하면 담당자가 따로 확인합니다."
          maxLength={BODY_MAX}
          value={draft.body}
          onChange={(e) => set('body')(e.target.value)}
          error={errors.body}
          className="min-h-[168px] md:min-h-[200px]"
        />
        <div className="banner banner-info">
          <i className="ic ic-info" aria-hidden="true" />
          <div className="banner-body">
            답변은 &lsquo;내 문의 내역&rsquo;과 알림으로 알려 드립니다. 첨부 파일은 받지 않습니다. 증빙이 필요하면 담당자가 화면으로 확인하고 사본은 저장하지 않습니다.
          </div>
        </div>
        <section aria-label="개인정보 처리 안내">
          <p className="t-xs muted">
            문의를 처리하려고 문의 내용, 계정 정보(닉네임·계정 이메일)와 고른 주문 정보를 씁니다. 문의 기록은 소비자 불만·분쟁 처리 기록으로 처리가 끝나고 3년 동안 보관한 뒤 지웁니다(전자상거래법 시행령 §6①4호).
          </p>
        </section>
        {/* 휴대폰: 접수(위)·돌아가기(아래) 꽉 찬 버튼. 태블릿: 돌아가기 1 : 접수 1.6. 데스크톱: 오른쪽 정렬 한 줄 */}
        <div className="col gap-2 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] md:gap-3 lg:flex lg:flex-row lg:justify-end">
          <button
            className="btn btn-primary btn-lg btn-block md:order-2 lg:w-auto lg:min-w-[220px]"
            type="submit"
            aria-busy={busy ? true : undefined}
            aria-disabled={busy || limited || acceptedWithoutTarget ? true : undefined}
            aria-describedby={limited ? 'q-limit' : undefined}
          >
            {busy ? (
              <>
                <span className="spinner" aria-hidden="true" />
                접수하는 중
              </>
            ) : acceptedWithoutTarget ? (
              '접수되었습니다'
            ) : (
              '문의를 접수합니다'
            )}
          </button>
          <Link className="btn btn-outline btn-lg btn-block md:order-1 lg:w-auto" href="/help">
            접수하지 않고 돌아가기
          </Link>
        </div>
      </form>

      <WebShellModal
        open={acctOpen}
        onClose={() => setAcctOpen(false)}
        title="계좌번호는 적지 않아도 됩니다. 지우고 보낼까요?"
        describedBy="ac-d"
        actions={
          <>
            <button className={webModalButtonClass('primary')} type="button" onClick={() => void send(maskAccountNumbers(draft.body))}>
              지우고 보내기
            </button>
            <button className={webModalButtonClass('outline')} type="button" onClick={() => void send(draft.body)}>
              그대로 보내기
            </button>
          </>
        }
      >
        <p className="t-sm muted md:text-md" id="ac-d">
          지우고 보내면 내용의 계좌번호를 &lsquo;(계좌번호 지움)&rsquo;으로 바꿔 보냅니다.
        </p>
      </WebShellModal>
    </>
  );
}
