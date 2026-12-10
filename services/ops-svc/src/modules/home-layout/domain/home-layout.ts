// 홈 구성(SCR-068 [홈 구성] 탭) 한 문서의 순수 규칙(F-03-5 OPS-410, ADR-0063, ADR-0199 결정 5).
// 배너·테마를 통째로 저장하고 판(version)으로 동시 수정을 막는다. 저장소·HTTP와 분리한다.
// 정본: openapi HomeLayout·HomeLayoutInput, proto CatalogAdminService.HomeLayout·HomeLayoutProblem, docs/data.md home_layout.
// 값의 상한(배너 10·테마 5·테마당 공연 20, alt 300·제목 40·부제 80·이름 30·사유 500)은 계약 그대로다.
export const HOME_LAYOUT_ID = '00000000-0000-7000-8000-000000000001';
export const HOME_BANNER_MAX = 10;
export const HOME_BANNER_ALT_MAX = 300;
export const HOME_BANNER_TITLE_MAX = 40;
export const HOME_BANNER_SUBTITLE_MAX = 80;
export const HOME_THEME_MAX = 5;
export const HOME_THEME_NAME_MAX = 30;
export const HOME_THEME_PRODUCTIONS_MIN = 1;
export const HOME_THEME_PRODUCTIONS_MAX = 20;
export const HOME_LAYOUT_REASON_MAX = 500;

export interface HomeBanner {
  /** 기존 배너를 그대로 둘 때의 ID. 새 배너면 없다 */
  readonly bannerId?: string;
  readonly productionId: string;
  /** POST /v1/ops/home-layout/banner-images로 먼저 올린 이미지 */
  readonly imageId: string;
  readonly alt: string;
  readonly title?: string;
  readonly subtitle?: string;
  /** 노출 시작(ISO-8601 UTC) */
  readonly displayFrom: string;
  /** 노출 끝(ISO-8601 UTC). 시작보다 늦다 */
  readonly displayUntil: string;
}

export interface HomeTheme {
  /** 기존 테마를 그대로 둘 때의 ID. 새 테마면 없다 */
  readonly themeId?: string;
  readonly name: string;
  /** 판매 승인된 공연만, 보이는 순서대로 */
  readonly productionIds: readonly string[];
  readonly displayFrom: string;
  readonly displayUntil: string;
}

/** home_layout 한 행. 판·갱신자·갱신 시각을 함께 둔다 */
export interface HomeLayoutRecord {
  readonly id: string;
  readonly version: number;
  readonly banners: readonly HomeBanner[];
  readonly themes: readonly HomeTheme[];
  readonly updatedBy: string;
  readonly updatedAtMs: number;
}

export interface HomeLayoutActor {
  readonly accountId: string;
  readonly sessionId: string;
  readonly role: string;
}

/** 응답 모양(openapi HomeLayout). 아직 저장한 적이 없으면 판 0·빈 배열이다 */
export interface HomeLayoutView {
  readonly version: number;
  readonly banners: HomeBanner[];
  readonly themes: HomeTheme[];
  readonly updatedBy?: string;
  readonly updatedAt?: string;
}

/** 요청 본문(openapi HomeLayoutInput). updatedBy·updatedAt은 서버가 채운다 */
export interface HomeLayoutSaveInput {
  readonly version: number;
  readonly banners: readonly HomeBannerInput[];
  readonly themes: readonly HomeThemeInput[];
  readonly reason: string;
}

export interface HomeBannerInput {
  readonly bannerId?: string;
  readonly productionId: string;
  readonly imageId: string;
  readonly alt: string;
  readonly title?: string;
  readonly subtitle?: string;
  readonly displayFrom: string;
  readonly displayUntil: string;
}

export interface HomeThemeInput {
  readonly themeId?: string;
  readonly name: string;
  readonly productionIds: readonly string[];
  readonly displayFrom: string;
  readonly displayUntil: string;
}

/** 본문 정규화에서 거절하는 까닭(응용이 400·422로 옮긴다). 판매 승인·이미지는 응용이 따로 본다(proto HomeLayoutProblem) */
export type HomeLayoutProblem = 'INVALID_BODY' | 'INVALID_PERIOD';

/** 본문 값을 정규화한 뒤 규칙에 걸린 곳. 응용이 400·422로 옮긴다 */
export class HomeLayoutRejected extends Error {
  constructor(
    readonly problem: HomeLayoutProblem,
    /** 틀린 곳(배너·테마의 차례나 칸 이름). 응답 detail에 싣는다 */
    readonly ref = '',
  ) {
    super(`홈 구성이 규칙에 맞지 않습니다: ${problem}${ref ? ` (${ref})` : ''}`);
    this.name = 'HomeLayoutRejected';
  }
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/** NFC 뒤 제어·양방향 제어 문자를 지운다(ASVS 1.3.3) */
export function normalizeHomeText(raw: string): string {
  return raw.normalize('NFC').replace(CONTROL, '');
}

const SEGMENTER = new Intl.Segmenter('ko', { granularity: 'grapheme' });

/** 정본의 글자 수(NFC 기준)로 센다 */
export function graphemes(text: string): number {
  let n = 0;
  for (const _ of SEGMENTER.segment(text)) n += 1;
  return n;
}

function text(raw: string, min: number, max: number, ref: string): string {
  const value = normalizeHomeText(raw).trim();
  const n = graphemes(value);
  if (n < min || n > max) throw new HomeLayoutRejected('INVALID_BODY', ref);
  return value;
}

function optionalText(raw: string | undefined, min: number, max: number, ref: string): string | undefined {
  if (raw === undefined) return undefined;
  return text(raw, min, max, ref);
}

/** ID 글자(공연·배너·테마). 계약에 길이 상한이 없어 빈 글자만 막는다(본문 전체는 서비스 본문 상한이 막는다) */
function idText(raw: string, ref: string): string {
  const value = normalizeHomeText(raw).trim();
  if (value === '') throw new HomeLayoutRejected('INVALID_BODY', ref);
  return value;
}

/** 기존 배너·테마 ID. 빈 글자는 새 것으로 본다 */
function optionalId(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const value = normalizeHomeText(raw).trim();
  return value === '' ? undefined : value;
}

/** ISO-8601 시각을 ms로. 끝이 시작 뒤가 아니면 422다(proto HomeLayoutProblem.INVALID_PERIOD) */
function period(from: string, until: string, ref: string): { fromMs: number; untilMs: number } {
  const fromMs = Date.parse(from);
  const untilMs = Date.parse(until);
  if (!Number.isFinite(fromMs) || !Number.isFinite(untilMs) || untilMs <= fromMs) throw new HomeLayoutRejected('INVALID_PERIOD', ref);
  return { fromMs, untilMs };
}

/** 본문을 정규화하고 계약의 상한·기간을 본다. 모르는 칸은 경계의 Zod가 이미 400으로 막았다 */
export function normalizeHomeLayoutInput(input: HomeLayoutSaveInput): { banners: HomeBanner[]; themes: HomeTheme[] } {
  if (!Number.isSafeInteger(input.version) || input.version < 0) throw new HomeLayoutRejected('INVALID_BODY', 'version');
  if (input.banners.length > HOME_BANNER_MAX) throw new HomeLayoutRejected('INVALID_BODY', 'banners');
  if (input.themes.length > HOME_THEME_MAX) throw new HomeLayoutRejected('INVALID_BODY', 'themes');

  const banners = input.banners.map((b, i): HomeBanner => {
    const ref = `banners[${i}]`;
    const { fromMs, untilMs } = period(b.displayFrom, b.displayUntil, `${ref}.displayUntil`);
    const bannerId = optionalId(b.bannerId);
    const title = optionalText(b.title, 1, HOME_BANNER_TITLE_MAX, `${ref}.title`);
    const subtitle = optionalText(b.subtitle, 1, HOME_BANNER_SUBTITLE_MAX, `${ref}.subtitle`);
    return {
      ...(bannerId !== undefined ? { bannerId } : {}),
      productionId: idText(b.productionId, `${ref}.productionId`),
      imageId: idText(b.imageId, `${ref}.imageId`),
      alt: text(b.alt, 1, HOME_BANNER_ALT_MAX, `${ref}.alt`),
      ...(title !== undefined ? { title } : {}),
      ...(subtitle !== undefined ? { subtitle } : {}),
      displayFrom: new Date(fromMs).toISOString(),
      displayUntil: new Date(untilMs).toISOString(),
    };
  });
  assertUnique(banners.flatMap((b) => (b.bannerId === undefined ? [] : [b.bannerId])), 'banners.bannerId');

  const themes = input.themes.map((t, i): HomeTheme => {
    const ref = `themes[${i}]`;
    const { fromMs, untilMs } = period(t.displayFrom, t.displayUntil, `${ref}.displayUntil`);
    if (t.productionIds.length < HOME_THEME_PRODUCTIONS_MIN || t.productionIds.length > HOME_THEME_PRODUCTIONS_MAX) throw new HomeLayoutRejected('INVALID_BODY', `${ref}.productionIds`);
    const themeId = optionalId(t.themeId);
    const productionIds = t.productionIds.map((p, j) => idText(p, `${ref}.productionIds[${j}]`));
    assertUnique(productionIds, `${ref}.productionIds`);
    return {
      ...(themeId !== undefined ? { themeId } : {}),
      name: text(t.name, 1, HOME_THEME_NAME_MAX, `${ref}.name`),
      productionIds,
      displayFrom: new Date(fromMs).toISOString(),
      displayUntil: new Date(untilMs).toISOString(),
    };
  });
  assertUnique(themes.flatMap((t) => (t.themeId === undefined ? [] : [t.themeId])), 'themes.themeId');

  return { banners, themes };
}

/** 같은 ID를 두 번 보내면 저장소(또는 core 기본 키)에서 부딪힌다. 본문 오류로 먼저 거른다 */
function assertUnique(values: readonly string[], ref: string): void {
  if (new Set(values).size !== values.length) throw new HomeLayoutRejected('INVALID_BODY', ref);
}

/** 저장 사유. 앞뒤 공백을 지우고 1~500자다(계약 HomeLayoutInput.reason) */
export function normalizeReason(raw: string): string {
  return text(raw, 1, HOME_LAYOUT_REASON_MAX, 'reason');
}

/** 이 구성이 참조하는 공연 ID(중복 없이 나온 차례대로) */
export function productionIdsOf(layout: { readonly banners: readonly HomeBanner[]; readonly themes: readonly HomeTheme[] }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of [...layout.banners.map((b) => b.productionId), ...layout.themes.flatMap((t) => t.productionIds)]) {
    if (seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

function copyBanner(b: HomeBanner): HomeBanner {
  return { ...b };
}

function copyTheme(t: HomeTheme): HomeTheme {
  return { ...t, productionIds: [...t.productionIds] };
}

/** 응답 모양으로. 저장한 적이 없으면 판 0이다(첫 저장의 If-Match는 "0") */
export function homeLayoutView(record: HomeLayoutRecord | undefined): HomeLayoutView {
  if (!record) return { version: 0, banners: [], themes: [] };
  return {
    version: record.version,
    banners: record.banners.map(copyBanner),
    themes: record.themes.map(copyTheme),
    updatedBy: record.updatedBy,
    updatedAt: new Date(record.updatedAtMs).toISOString(),
  };
}

/** 감사 기록에 남길 전후 값. 첫 저장은 before가 null이다 */
export interface HomeLayoutSnapshot {
  readonly banners: HomeBanner[];
  readonly themes: HomeTheme[];
}

export function snapshotOf(layout: { readonly banners: readonly HomeBanner[]; readonly themes: readonly HomeTheme[] }): HomeLayoutSnapshot {
  return { banners: layout.banners.map(copyBanner), themes: layout.themes.map(copyTheme) };
}

/** If-Match 판 읽기(admin-accounts·notice-templates와 같은 꼴: "7" 또는 W/"7") */
export function parseIfMatch(raw: string | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const m = /^(?:W\/)?"(\d{1,15})"$/.exec(raw.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export function etagOf(version: number): string {
  return `"${version}"`;
}
