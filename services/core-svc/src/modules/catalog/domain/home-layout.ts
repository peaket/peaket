// 도메인 층: 홈 구성 게시(proto CatalogAdminService.PublishHomeLayout, F-03-5, ADR-0063·0148 결정 7).
// ops-svc가 저장한 배너·테마를 통째로 받아 core 읽기 표(home_banner·home_theme·home_theme_item)에 옮긴다.
// 배너 이미지는 CreateBannerUpload·CompleteBannerUpload가 image_job에 HOME_BANNER·DONE·ACCEPTED로 남긴 것만 쓸 수 있고,
// 그 밖의 이미지 ID는 IMAGE_NOT_FOUND로 거절한다(SCR-068, ADR-0148 결정 7).
import { HOME_BANNER_MAX, HOME_THEME_MAX, HOME_THEME_ITEMS_MAX } from './home-feed.js';

export const HOME_LAYOUT_BANNER_ALT_MAX = 300;
export const HOME_LAYOUT_BANNER_TITLE_MAX = 40;
export const HOME_LAYOUT_BANNER_SUBTITLE_MAX = 80;
export const HOME_LAYOUT_THEME_NAME_MAX = 30;
export const HOME_LAYOUT_REASON_MAX = 500;

/** proto HomeLayoutProblem. 응답의 issues에 이 이름 그대로 싣는다 */
export type HomeLayoutPublishProblem = 'PRODUCTION_NOT_APPROVED' | 'INVALID_PERIOD' | 'IMAGE_NOT_FOUND';

export interface HomeLayoutPublishIssue {
  readonly problem: HomeLayoutPublishProblem;
  /** 틀린 대상의 ID(공연·이미지·배너·테마). 새 배너·테마라 ID가 없으면 빈 글자 */
  readonly refId: string;
}

export interface HomeLayoutPublishBanner {
  /** 기존 배너를 그대로 둘 때의 ID. 새 배너면 없다 */
  readonly bannerId?: string;
  readonly productionId: string;
  readonly imageId: string;
  readonly alt: string;
  readonly title?: string;
  readonly subtitle?: string;
  readonly displayFromMs: number;
  readonly displayUntilMs: number;
}

export interface HomeLayoutPublishTheme {
  /** 기존 테마를 그대로 둘 때의 ID. 새 테마면 없다 */
  readonly themeId?: string;
  readonly name: string;
  readonly productionIds: readonly string[];
  readonly displayFromMs: number;
  readonly displayUntilMs: number;
}

export interface HomeLayoutPublishRequest {
  /** ops-svc 감사 기록 ID(멱등 키). core는 지금은 값만 받고 따로 기억하지 않는다 */
  readonly requestId: string;
  /** If-Match로 받은 판. 새 판은 이 값 + 1이다 */
  readonly expectedVersion: number;
  readonly banners: readonly HomeLayoutPublishBanner[];
  readonly themes: readonly HomeLayoutPublishTheme[];
  readonly reason: string;
  /** 저장한 운영자의 관리 계정 ID. updated_by에 남긴다 */
  readonly actedBy: string;
}

/** 저장소가 한 트랜잭션에서 통째로 바꿀 행. imageKey는 이미지 원장이 확인한 공개 파생본 키다 */
export interface HomeBannerWriteRow {
  readonly id: string;
  readonly productionId: string;
  readonly imageKey: string;
  readonly alt: string;
  readonly title?: string;
  readonly subtitle?: string;
  readonly sortOrder: number;
  readonly displayFrom: Date;
  readonly displayUntil: Date;
}

export interface HomeThemeWriteRow {
  readonly id: string;
  readonly name: string;
  readonly productionIds: readonly string[];
  readonly sortOrder: number;
  readonly displayFrom: Date;
  readonly displayUntil: Date;
}

export interface HomeLayoutWrite {
  readonly version: number;
  readonly banners: readonly HomeBannerWriteRow[];
  readonly themes: readonly HomeThemeWriteRow[];
  readonly actedBy: string;
  readonly now: Date;
}

/** 게시한 구성(응답 proto HomeLayout의 모양). imageId는 요청의 값을 그대로 돌려준다 */
export interface HomeLayoutPublished {
  readonly version: number;
  readonly banners: readonly HomeLayoutPublishBanner[];
  readonly themes: readonly HomeLayoutPublishTheme[];
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

export type HomeLayoutPublishOutcome =
  | { readonly result: 'APPLIED'; readonly layout: HomeLayoutPublished }
  | { readonly result: 'VERSION_MISMATCH' }
  | { readonly result: 'INVALID_CONTENT'; readonly issues: readonly HomeLayoutPublishIssue[] };

/** 요청의 모양이 계약을 벗어났다(gRPC INVALID_ARGUMENT). 내용 규칙 위반은 issues로 돌려준다 */
export class HomeLayoutInvalidRequest extends Error {
  constructor(readonly field: string) {
    super(`홈 구성 요청이 올바르지 않습니다: ${field}`);
    this.name = 'HomeLayoutInvalidRequest';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
const SEGMENTER = new Intl.Segmenter('ko', { granularity: 'grapheme' });

/** 정본의 글자 수(NFC 기준). ops-svc의 같은 규칙과 값을 맞춘다 */
export function graphemes(text: string): number {
  let n = 0;
  for (const _ of SEGMENTER.segment(text)) n += 1;
  return n;
}

function text(raw: string, min: number, max: number, field: string): string {
  const value = raw.normalize('NFC').replace(CONTROL, '').trim();
  const n = graphemes(value);
  if (n < min || n > max) throw new HomeLayoutInvalidRequest(field);
  return value;
}

function optionalText(raw: string | undefined, min: number, max: number, field: string): string | undefined {
  if (raw === undefined) return undefined;
  return text(raw, min, max, field);
}

function id(raw: string, field: string): string {
  const value = raw.normalize('NFC').replace(CONTROL, '').trim();
  if (!UUID.test(value)) throw new HomeLayoutInvalidRequest(field);
  return value.toLowerCase();
}

/** 이미지 ID는 계약에 꼴 제한이 없다. 모르는 값은 IMAGE_NOT_FOUND로 돌려준다 */
function idText(raw: string, field: string): string {
  const value = raw.normalize('NFC').replace(CONTROL, '').trim();
  if (value === '') throw new HomeLayoutInvalidRequest(field);
  return value;
}

function optionalId(raw: string | undefined, field: string): string | undefined {
  if (raw === undefined) return undefined;
  const value = raw.normalize('NFC').replace(CONTROL, '').trim();
  if (value === '') return undefined;
  if (!UUID.test(value)) throw new HomeLayoutInvalidRequest(field);
  return value.toLowerCase();
}

function unique(values: readonly string[], field: string): void {
  if (new Set(values).size !== values.length) throw new HomeLayoutInvalidRequest(field);
}

function period(fromMs: number, untilMs: number): boolean {
  return Number.isSafeInteger(fromMs) && Number.isSafeInteger(untilMs) && untilMs > fromMs;
}

export interface CheckedHomeLayoutRequest {
  readonly banners: readonly HomeLayoutPublishBanner[];
  readonly themes: readonly HomeLayoutPublishTheme[];
  /** 기간이 틀린 배너·테마. 있으면 저장하지 않고 INVALID_CONTENT로 답한다 */
  readonly issues: readonly HomeLayoutPublishIssue[];
}

/**
 * 요청의 모양·상한·글자 수를 계약 범위로 정규화한다. 기간 오류는 issue로 모아 응답의 issues에 싣는다
 * (proto HomeLayoutProblem.INVALID_PERIOD). 개수·글자 길이·ID 꼴 위반은 INVALID_ARGUMENT다.
 */
export function checkHomeLayoutPublish(r: HomeLayoutPublishRequest): CheckedHomeLayoutRequest {
  if (!Number.isSafeInteger(r.expectedVersion) || r.expectedVersion < 0) throw new HomeLayoutInvalidRequest('expected_version');
  if (typeof r.requestId !== 'string' || r.requestId.trim() === '') throw new HomeLayoutInvalidRequest('request_id');
  if (r.banners.length > HOME_BANNER_MAX) throw new HomeLayoutInvalidRequest('banners');
  if (r.themes.length > HOME_THEME_MAX) throw new HomeLayoutInvalidRequest('themes');
  text(r.reason, 1, HOME_LAYOUT_REASON_MAX, 'reason');
  id(r.actedBy, 'acted_by');

  const issues: HomeLayoutPublishIssue[] = [];
  const bannerIds: string[] = [];
  const banners = r.banners.map((b, i): HomeLayoutPublishBanner => {
    const field = `banners[${i}]`;
    const bannerId = optionalId(b.bannerId, `${field}.banner_id`);
    if (bannerId !== undefined) bannerIds.push(bannerId);
    const title = optionalText(b.title, 1, HOME_LAYOUT_BANNER_TITLE_MAX, `${field}.title`);
    const subtitle = optionalText(b.subtitle, 1, HOME_LAYOUT_BANNER_SUBTITLE_MAX, `${field}.subtitle`);
    const checked: HomeLayoutPublishBanner = {
      ...(bannerId !== undefined ? { bannerId } : {}),
      productionId: id(b.productionId, `${field}.production_id`),
      imageId: idText(b.imageId, `${field}.image_id`),
      alt: text(b.alt, 1, HOME_LAYOUT_BANNER_ALT_MAX, `${field}.alt`),
      ...(title !== undefined ? { title } : {}),
      ...(subtitle !== undefined ? { subtitle } : {}),
      displayFromMs: b.displayFromMs,
      displayUntilMs: b.displayUntilMs,
    };
    if (!period(b.displayFromMs, b.displayUntilMs)) issues.push({ problem: 'INVALID_PERIOD', refId: bannerId ?? '' });
    return checked;
  });
  unique(bannerIds, 'banners.banner_id');

  const themeIds: string[] = [];
  const themes = r.themes.map((t, i): HomeLayoutPublishTheme => {
    const field = `themes[${i}]`;
    const themeId = optionalId(t.themeId, `${field}.theme_id`);
    if (themeId !== undefined) themeIds.push(themeId);
    if (t.productionIds.length < 1 || t.productionIds.length > HOME_THEME_ITEMS_MAX) throw new HomeLayoutInvalidRequest(`${field}.production_ids`);
    const productionIds = t.productionIds.map((p, j) => id(p, `${field}.production_ids[${j}]`));
    unique(productionIds, `${field}.production_ids`);
    if (!period(t.displayFromMs, t.displayUntilMs)) issues.push({ problem: 'INVALID_PERIOD', refId: themeId ?? '' });
    return {
      ...(themeId !== undefined ? { themeId } : {}),
      name: text(t.name, 1, HOME_LAYOUT_THEME_NAME_MAX, `${field}.name`),
      productionIds,
      displayFromMs: t.displayFromMs,
      displayUntilMs: t.displayUntilMs,
    };
  });
  unique(themeIds, 'themes.theme_id');

  return { banners, themes, issues };
}

/** 이 구성이 참조하는 공연 ID(중복 없이 나온 차례대로) */
export function productionIdsOf(layout: { readonly banners: readonly HomeLayoutPublishBanner[]; readonly themes: readonly HomeLayoutPublishTheme[] }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of [...layout.banners.map((b) => b.productionId), ...layout.themes.flatMap((t) => t.productionIds)]) {
    if (seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}
