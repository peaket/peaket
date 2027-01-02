// 문의 API 응답(openapi Inquiry·InquiryPage)을 화면 값으로 바꾸고, 접수 본문·상세 주소·오류 문구를 만든다.
// 목업 목록은 ?state= 미리보기만 쓰고, 실제 경로는 이 파일이 서버 값을 화면 모양으로 옮긴다.
// 이 파일은 node --test가 타입 지우기로 그대로 읽는다(값 import는 같은 조각 model.ts, shared/lib/kst.ts, 가져오기가 없는 @peaket/api-client/field-errors뿐이다).
import type {
  Inquiry as ApiInquiry,
  InquiryMessage as ApiInquiryMessage,
  InquiryPage as ApiInquiryPage,
  InquiryStatus as ApiInquiryStatus,
  ListInquiriesStatusItem,
} from '@peaket/api-client/model';
import { refusedFields } from '@peaket/api-client/field-errors';
import { dateTimeText, kstParts, parseTime } from '../../shared/lib/kst.ts';
import {
  INQUIRY_CATEGORY_OF,
  inquiryHref,
  type Inquiry,
  type InquiryCategoryCode,
  type InquiryMessage,
  type InquiryStatus,
  type InquiryType,
} from './model.ts';

const STATUS_LABEL: Readonly<Record<ApiInquiryStatus, InquiryStatus>> = {
  RECEIVED: '접수됨',
  IN_PROGRESS: '처리 중',
  ANSWERED: '답변 완료',
  CLOSED: '닫힘',
};

/** 접수 본문의 category(openapi InquiryCategory) → 화면 유형 12개 */
const TYPE_BY_CATEGORY: Readonly<Record<string, InquiryType>> = Object.fromEntries(
  (Object.entries(INQUIRY_CATEGORY_OF) as [InquiryType, InquiryCategoryCode][]).map(([type, code]) => [code, type]),
);

/** 서버 상태 → 화면 배지 글자. 모르는 값은 '접수됨'으로 둔다 */
export function inquiryStatusOf(raw: ApiInquiryStatus | undefined): InquiryStatus {
  return raw === undefined ? '접수됨' : (STATUS_LABEL[raw] ?? '접수됨');
}

/** 서버 category → 화면 유형. 모르는 값은 '기타'다 */
export function inquiryTypeOfCategory(raw: string | undefined): InquiryType {
  return (raw !== undefined ? TYPE_BY_CATEGORY[raw] : undefined) ?? '기타';
}

/** '10/14(수)' · 값이 없거나 틀리면 undefined */
export function inquiryDateText(iso: string | null | undefined): string | undefined {
  const ms = parseTime(iso);
  if (ms === undefined) return undefined;
  const k = kstParts(ms);
  return `${k.m}/${k.d}(${k.wd})`;
}

/** '10/14(수) 20:31' · 값이 없거나 틀리면 undefined */
export function inquiryDateTimeText(iso: string | null | undefined): string | undefined {
  const ms = parseTime(iso);
  return ms === undefined ? undefined : dateTimeText(ms);
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

function orderOf(raw: ApiInquiry): Inquiry['order'] | undefined {
  const ref = text(raw.orderRef);
  const summary = text(raw.orderSummary);
  if (ref === undefined && summary === undefined) return undefined;
  const label = summary ?? ref ?? '';
  return {
    id: ref ?? '',
    // 주문 id는 응답에 없다(예매번호만 온다). 주문 목록으로 보낸다(SCR-055)
    href: '/my/orders',
    kind: /굿즈|상품/.test(label) ? 'goods' : 'ticket',
    label,
    short: label,
    ...(ref !== undefined ? { bookingNo: ref } : {}),
  };
}

function disputeOf(raw: ApiInquiry): Inquiry['dispute'] | undefined {
  const progress = inquiryDateText(raw.progressDueAt);
  const result = inquiryDateText(raw.resultDueAt);
  return progress !== undefined && result !== undefined ? { progressDue: progress, resultDue: result } : undefined;
}

function messageKindOf(raw: ApiInquiryMessage): InquiryMessage['kind'] {
  if (raw.kind === 'ANSWER') return '답변';
  if (raw.kind === 'PROGRESS') return '진행 경과';
  return raw.authorKind === 'FAN' ? '내 문의' : '진행 경과';
}

/** 문의 기록 한 줄. 시각은 KST다 */
export function toInquiryMessageView(raw: ApiInquiryMessage, fallbackId = ''): InquiryMessage {
  const id = text(raw.messageId) ?? fallbackId;
  return {
    ...(id !== '' ? { id } : {}),
    kind: messageKindOf(raw),
    at: inquiryDateTimeText(raw.createdAt) ?? '—',
    body: text(raw.body) ?? '',
  };
}

function messagesOf(raw: ApiInquiry): readonly InquiryMessage[] {
  const rows = [...(raw.messages ?? [])].sort((a, b) => (parseTime(a.createdAt) ?? 0) - (parseTime(b.createdAt) ?? 0));
  return rows.map((m) => toInquiryMessageView(m));
}

/** 상세·목록 공통 문의 값. id가 없는 응답은 fallbackId(주소의 id)를 쓴다 */
export function toInquiryView(raw: ApiInquiry, fallbackId = ''): Inquiry {
  const id = text(raw.inquiryId) ?? fallbackId;
  const created = parseTime(raw.createdAt);
  const answered = parseTime(raw.answeredAt);
  const closed = parseTime(raw.closedAt);
  const order = orderOf(raw);
  const dispute = disputeOf(raw);
  return {
    id,
    no: text(raw.number) ?? '—',
    status: inquiryStatusOf(raw.status),
    type: inquiryTypeOfCategory(raw.category),
    title: text(raw.title) ?? '(제목 없음)',
    submittedDate: created === undefined ? '—' : (inquiryDateText(raw.createdAt) ?? '—'),
    submittedAt: created === undefined ? '—' : (inquiryDateTimeText(raw.createdAt) ?? '—'),
    ...(answered === undefined ? {} : { answeredDate: inquiryDateText(raw.answeredAt) }),
    ...(raw.hasNewAnswer === true ? { newAnswer: true } : {}),
    ...(order === undefined ? {} : { order }),
    ...(dispute === undefined ? {} : { dispute }),
    ...(closed === undefined ? {} : { closedDate: inquiryDateText(raw.closedAt) }),
    messages: messagesOf(raw),
  };
}

export interface InquiryPageView {
  items: readonly Inquiry[];
  total: number;
}

/** 목록 응답. 서버가 최근 순으로 주고(created_at desc), id 없는 줄은 버린다 */
export function toInquiryPage(raw: ApiInquiryPage): InquiryPageView {
  const rows = [...(raw.items ?? [])].sort((a, b) => (parseTime(b.createdAt) ?? 0) - (parseTime(a.createdAt) ?? 0));
  const items = rows.map((r) => toInquiryView(r)).filter((q) => q.id !== '');
  return { items, total: raw.total ?? items.length };
}

/** 상세 응답. 주소의 id를 id가 빈 응답의 대체값으로 쓴다 */
export function toInquiryDetail(raw: ApiInquiry, id: string): Inquiry {
  return toInquiryView(raw, id);
}

export type InquiryFilterKey = 'all' | 'waiting' | 'answered' | 'closed';
export type InquiryApiStatus = ListInquiriesStatusItem;

/** 목록 칩 → 화면 상태(미리보기가 화면에서 거를 때) */
export function inquiryDisplayStatusesOf(filter: InquiryFilterKey): readonly InquiryStatus[] {
  switch (filter) {
    case 'waiting':
      return ['접수됨', '처리 중'];
    case 'answered':
      return ['답변 완료'];
    case 'closed':
      return ['닫힘'];
    default:
      return ['접수됨', '처리 중', '답변 완료', '닫힘'];
  }
}

/** 목록 칩 → 서버 status 필터(전체면 보내지 않는다) */
export function inquiryApiStatusesOf(filter: InquiryFilterKey): readonly InquiryApiStatus[] | undefined {
  switch (filter) {
    case 'waiting':
      return ['RECEIVED', 'IN_PROGRESS'];
    case 'answered':
      return ['ANSWERED'];
    case 'closed':
      return ['CLOSED'];
    default:
      return undefined;
  }
}

/** 문의하기 입력(화면 값) → POST /v1/inquiries 본문. 유형이 12개 밖이면 null */
export interface InquiryDraftLike {
  type: string;
  orderId: string;
  title: string;
  body: string;
}

export interface InquiryCreateBody {
  category: InquiryCategoryCode;
  orderRef?: string;
  title: string;
  body: string;
}

export function inquiryCreateBodyOf(draft: InquiryDraftLike): InquiryCreateBody | null {
  const category = INQUIRY_CATEGORY_OF[draft.type as InquiryType];
  if (category === undefined) return null;
  const orderRef = draft.orderId.trim();
  return {
    category,
    ...(orderRef === '' ? {} : { orderRef }),
    title: draft.title.trim(),
    body: draft.body.trim(),
  };
}

export interface CreatedInquiry {
  inquiryId?: string;
  number?: string;
  /** 응답의 Location 머리(201) */
  location?: string | null;
}

/** 201 응답 → 접수한 문의 상세 주소. inquiryId가 없으면 Location을 읽는다. 둘 다 없으면 null */
export function createdInquiryHref(created: CreatedInquiry): string | null {
  const id = text(created.inquiryId);
  if (id !== undefined) return inquiryHref(id);
  const location = text(created.location);
  if (location === undefined) return null;
  let path: string;
  try {
    path = new URL(location, 'http://peaket.invalid').pathname;
  } catch {
    return null;
  }
  const m = /\/v1\/inquiries\/([^/]+)\/?$/.exec(path);
  if (!m) return null;
  try {
    return inquiryHref(decodeURIComponent(m[1]!));
  } catch {
    return null;
  }
}

export type InquiryProblemKind = 'auth' | 'forbidden' | 'not-found' | 'conflict' | 'invalid' | 'limit' | 'unavailable' | 'offline' | 'error';
export type InquiryProblemAction = 'list' | 'detail' | 'create' | 'message';

export interface InquiryProblem {
  kind: InquiryProblemKind;
  message: string;
  /** [다시 시도]를 둘 수 있는가 */
  retry: boolean;
  /** 입력 칸에 붙일 오류(있으면) */
  field?: 'title' | 'body' | 'order' | 'form';
}

/** 오류 type URI의 마지막 이름(예: …/inquiry-body-invalid → inquiry-body-invalid) */
function problemNameOf(e: unknown): string | undefined {
  const t = typeof e === 'object' && e !== null ? (e as { type?: unknown }).type : undefined;
  return typeof t === 'string' ? t.split('/').filter(Boolean).pop() : undefined;
}

const messageForLength = (action: InquiryProblemAction): string => {
  if (action === 'create') return '제목은 5~50자, 내용은 10~2,000자까지 쓸 수 있습니다';
  if (action === 'message') return '추가 문의는 10~2,000자까지 쓸 수 있습니다';
  return '입력한 내용의 길이를 확인해 주세요';
};

/** 접수 본문의 칸 → 화면 칸 */
const CREATE_FIELDS = { '#/title': 'title', '#/body': 'body' } as const;
const TEXT_REFUSALS: Readonly<Record<'title' | 'body', InquiryProblem>> = {
  title: { kind: 'invalid', message: '제목은 5자 이상 50자까지 쓸 수 있습니다', retry: false, field: 'title' },
  body: { kind: 'invalid', message: '내용은 10자 이상 2,000자까지 쓸 수 있습니다', retry: false, field: 'body' },
};

/** API 오류·연결 실패를 화면 문구로. list는 첫 조회, create는 접수, message는 추가 문의다 */
export function inquiryProblem(e: unknown, action: InquiryProblemAction = 'list'): InquiryProblem {
  const status = typeof e === 'object' && e !== null && typeof (e as { status?: unknown }).status === 'number' ? (e as { status: number }).status : 0;
  const name = problemNameOf(e);
  if (status === 0) return { kind: 'offline', message: '연결이 끊겼습니다. 연결을 확인한 뒤 다시 시도해 주세요', retry: true };
  if (status === 401) return { kind: 'auth', message: '로그인한 뒤 다시 시도해 주세요', retry: false };
  if (status === 403) {
    return {
      kind: 'forbidden',
      message: action === 'create' ? '문의를 접수할 수 없습니다. 계정 상태를 확인해 주세요' : '이 문의를 볼 수 없습니다',
      retry: false,
    };
  }
  if (status === 404) return { kind: 'not-found', message: '문의를 찾을 수 없습니다', retry: false };
  if (status === 409) {
    return action === 'message'
      ? { kind: 'conflict', message: '닫힌 문의입니다. 더 궁금한 점은 새로 문의해 주세요', retry: false }
      : { kind: 'conflict', message: '이미 처리된 요청입니다. 화면을 새로 고쳐 주세요', retry: false };
  }
  if (status === 400) {
    // 추가 문의 창에는 칸이 하나라 칸을 가르지 않는다
    const [field] = action === 'create' ? refusedFields(e, CREATE_FIELDS) : [];
    return field ? TEXT_REFUSALS[field] : { kind: 'invalid', message: messageForLength(action), retry: false, field: 'form' };
  }
  if (status === 422) {
    if (name === 'inquiry-title-invalid') return TEXT_REFUSALS.title;
    if (name === 'inquiry-body-invalid') return TEXT_REFUSALS.body;
    if (name === 'order-ref-invalid') return { kind: 'invalid', message: '관련 주문을 확인할 수 없습니다. 관련 주문을 다시 골라 주세요', retry: false, field: 'order' };
    return { kind: 'invalid', message: '입력한 내용을 확인해 주세요', retry: false, field: 'form' };
  }
  if (status === 429) {
    return action === 'create'
      ? { kind: 'limit', message: '오늘은 더 접수할 수 없습니다', retry: false }
      : { kind: 'limit', message: '요청이 많습니다. 잠시 뒤 다시 시도해 주세요', retry: false };
  }
  if (status === 503 && name === 'order-lookup-unavailable') {
    return { kind: 'unavailable', message: '관련 주문을 확인하지 못했습니다. 관련 주문을 선택하지 않고 다시 접수하거나 잠시 뒤 다시 시도해 주세요', retry: true, field: 'order' };
  }
  if (status >= 500) {
    const message =
      action === 'create'
        ? '접수하지 못했습니다. 입력한 내용은 그대로 있습니다. 다시 시도해 주세요'
        : action === 'message'
          ? '추가 문의를 보내지 못했습니다. 입력한 내용은 그대로 있습니다. 다시 시도해 주세요'
          : '잠시 뒤 다시 시도해 주세요';
    return { kind: 'unavailable', message, retry: true };
  }
  return {
    kind: 'error',
    message: action === 'create' ? '문의를 접수하지 못했습니다' : action === 'message' ? '추가 문의를 보내지 못했습니다' : '문의를 불러오지 못했습니다',
    retry: true,
  };
}
