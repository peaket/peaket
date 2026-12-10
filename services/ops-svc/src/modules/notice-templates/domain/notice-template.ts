// 대기실 공지 템플릿 한 건의 순수 규칙(F-03-5 OPS-410, POL-021 명령 7, ADR-0060·0062).
// 검토 중(IN_REVIEW)으로 시작하고, commander가 네 언어를 모두 확인해 승인(APPROVED)해야 명령 7에서 고를 수 있다.
// 저장소·HTTP와 분리한다. 본문은 NFC 뒤 제어·양방향 제어 문자를 지우고, 길이는 글자 수(grapheme)로 센다.
export const NOTICE_TEMPLATE_STATUSES = ['IN_REVIEW', 'APPROVED'] as const;
export const NOTICE_LANGS = ['ko', 'en', 'ja', 'zh'] as const;
export const NOTICE_TEMPLATE_ID = /^[a-z][a-z0-9-]{2,39}$/;
export const NOTICE_TEMPLATE_TITLE_MAX = 60;
export const NOTICE_TEMPLATE_TEXT_MAX = 120;

export type NoticeTemplateStatus = (typeof NOTICE_TEMPLATE_STATUSES)[number];
export type NoticeLang = (typeof NOTICE_LANGS)[number];
export type NoticeTexts = Partial<Record<NoticeLang, string>>;

export interface NoticeTemplateRecord {
  readonly id: string;
  /** 명령 7의 templateId(예 entry-delay). 만든 뒤 바꾸지 않는다 */
  readonly templateId: string;
  readonly title: string;
  readonly texts: NoticeTexts;
  readonly status: NoticeTemplateStatus;
  /** 승인한 관리 계정 ID. 승인 전에는 null */
  readonly approvedBy: string | null;
  readonly approvedRole: string | null;
  readonly approvedAtMs: number | null;
  readonly lastUsedAtMs: number | null;
  /** 판. 응답 ETag와 PATCH·승인의 If-Match에 쓴다 */
  readonly version: number;
  readonly createdBy: string;
  readonly createdByRole: string;
  readonly idempotencyKey: string;
  /** 같은 키의 다른 본문을 가려내는 SHA-256(hex). 공개하지 않는다 */
  readonly requestHash: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

/** 승인 기록. 검토한 판과 승인 뒤 판을 함께 남긴다 */
export interface NoticeTemplateApprovalRecord {
  readonly approvalId: string;
  /** notice_template.id(내부 UUID). templateId(slug)가 아니다 */
  readonly templateId: string;
  readonly reviewedVersion: number;
  readonly approvedVersion: number;
  readonly approvedBy: string;
  readonly approvedRole: string;
  readonly approvedAtMs: number;
}

export interface NoticeTemplateActor {
  readonly accountId: string;
  readonly sessionId: string;
  readonly role: string;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/** NFC 뒤 제어·양방향 제어 문자를 지운다(ASVS 1.3.3) */
export function normalizeNoticeText(raw: string): string {
  return raw.normalize('NFC').replace(CONTROL, '');
}

const SEGMENTER = new Intl.Segmenter('ko', { granularity: 'grapheme' });

/** 정본의 글자 수(NFC 기준)로 센다 */
export function graphemes(text: string): number {
  let n = 0;
  for (const _ of SEGMENTER.segment(text)) n += 1;
  return n;
}

/** 제목을 정규화하고 1~60자로 자른다. 벗어나면 Error('title-invalid') */
export function normalizeTitle(raw: string): string {
  const text = normalizeNoticeText(raw).trim();
  const n = graphemes(text);
  if (n < 1 || n > NOTICE_TEMPLATE_TITLE_MAX) throw new Error('title-invalid');
  return text;
}

/** 언어별 문구를 정규화한다. 값이 있는 언어만 남기고, 각 1~120자여야 한다 */
export function normalizeTexts(raw: Partial<Record<string, string>>): NoticeTexts {
  const out: NoticeTexts = {};
  for (const lang of NOTICE_LANGS) {
    const value = raw[lang];
    if (value === undefined) continue;
    const text = normalizeNoticeText(value).trim();
    const n = graphemes(text);
    if (n < 1 || n > NOTICE_TEMPLATE_TEXT_MAX) throw new Error('text-invalid');
    out[lang] = text;
  }
  return out;
}

/** 승인 전에 네 언어가 모두 있는지 본다(없으면 422). 정본: "ko·en·ja·zh 네 언어가 모두 있어야 승인한다" */
export function missingNoticeLanguages(texts: NoticeTexts): NoticeLang[] {
  return NOTICE_LANGS.filter((lang) => typeof texts[lang] !== 'string' || texts[lang]!.trim() === '');
}

/** If-Match 판 읽기(admin-accounts·cases와 같은 꼴: "7" 또는 W/"7") */
export function parseIfMatch(raw: string | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const m = /^(?:W\/)?"(\d{1,15})"$/.exec(raw.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function etagOf(version: number): string {
  return `"${version}"`;
}

/** 응답의 판(ETag)는 새 판이다. 승인한 판은 계약의 approvedBy·approvedAt 칸으로 보인다 */
export interface NoticeTemplateView {
  readonly templateId: string;
  readonly title: string;
  readonly texts: NoticeTexts;
  readonly status: NoticeTemplateStatus;
  readonly approvedBy: { readonly adminAccountId: string; readonly displayName: null; readonly role: string } | null;
  readonly approvedAt: string | null;
  readonly lastUsedAt: string | null;
  readonly version: number;
}

export function noticeTemplateView(record: NoticeTemplateRecord): NoticeTemplateView {
  return {
    templateId: record.templateId,
    title: record.title,
    texts: { ...record.texts },
    status: record.status,
    approvedBy: record.approvedBy === null ? null : { adminAccountId: record.approvedBy, displayName: null, role: record.approvedRole ?? 'commander' },
    approvedAt: record.approvedAtMs === null ? null : new Date(record.approvedAtMs).toISOString(),
    lastUsedAt: record.lastUsedAtMs === null ? null : new Date(record.lastUsedAtMs).toISOString(),
    version: record.version,
  };
}
