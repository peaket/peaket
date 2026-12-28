// SCR-048 검색 이름 관리(POL-045, ADR-0093·0094): 다른 이름 고치기의 값 검사와 오류 글, 화면 주소.
import type { ListOpsArtists200ItemsItem, ListOpsPlaces200ItemsItem } from '@peaket/api-client/model';
import { failureOf } from '@/shared/api/ops-read';

export type NameKind = 'artist' | 'place';
export const NAME_KIND_LABEL: Record<NameKind, string> = { artist: '아티스트', place: '공연장' };

/** 다른 이름을 고칠 대상. version은 If-Match로 보내는 판이다 */
export interface NameTarget {
  id: string;
  name: string;
  version: number;
  aliases: readonly string[];
}
export interface PlaceTarget extends NameTarget {
  address: string;
  region: string;
  status: 'ACTIVE' | 'CLOSED';
}

const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');

export const artistTargetsOf = (items: readonly ListOpsArtists200ItemsItem[]): NameTarget[] =>
  items.flatMap(({ artistId, name, version, aliases }) => (artistId && name && version !== undefined ? [{ id: artistId, name, version, aliases: aliases ?? [] }] : []));

export const placeTargetsOf = (items: readonly ListOpsPlaces200ItemsItem[]): PlaceTarget[] =>
  items.flatMap(({ placeId, name, version, aliases, address, region, status }) =>
    placeId && name && version !== undefined ? [{ id: placeId, name, version, aliases: aliases ?? [], address: textOf(address), region: textOf(region), status: status === 'CLOSED' ? ('CLOSED' as const) : ('ACTIVE' as const) }] : [],
  );

export const ARTIST_PLACE_ALIAS_MAX = 20;
export const PRODUCTION_ALIAS_MAX = 5;
const ALIAS_LENGTH_MAX = 100;

/** 한 줄에 하나씩 적은 글을 목록으로. 앞뒤 빈칸과 겹친 이름을 버린다 */
export const aliasesOf = (text: string): string[] => [...new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))];

export function aliasIssue(aliases: readonly string[], max: number): string | null {
  if (aliases.length > max) return `다른 이름은 ${max}개까지 둘 수 있습니다. 지금 ${aliases.length}개입니다`;
  if (aliases.some((a) => [...a].length > ALIAS_LENGTH_MAX)) return `다른 이름 하나는 ${ALIAS_LENGTH_MAX}자까지입니다`;
  return null;
}

export function namesProblem(e: unknown): string {
  const { status } = failureOf(e);
  if (status === 412) return '다른 사람이 먼저 고쳤습니다. 다시 찾아 지금 값을 확인한 뒤 고쳐 주세요.';
  if (status === 403) return '이름을 고치는 일은 operator·commander만 합니다.';
  if (status === 404) return '대상을 찾을 수 없습니다. 다시 찾아 주세요.';
  if (status === 409) return '같은 이름이 이미 있습니다.';
  if (status === 400 || status === 422) return '적은 이름과 사유를 다시 확인해 주세요.';
  return '고치지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
}

/** 검색 이름 관리를 여는 주소. 이름을 주면 그 이름으로 바로 찾는다 */
export function searchNamesHref(kind: NameKind = 'artist', q = ''): string {
  const params = new URLSearchParams({ view: 'names', kind, ...(q ? { q } : {}) });
  return `/sale-reviews?${params.toString()}`;
}

const DAY_MS = 86_400_000;
const KST_MS = 9 * 3_600_000;
/** 그 시각이 든 주의 월요일(KST 날짜). 0건 검색어는 주마다 한 목록이다 */
export function mondayOf(nowMs: number): string {
  const kst = new Date(nowMs + KST_MS);
  return new Date(kst.getTime() - ((kst.getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}
export const weekBefore = (monday: string, weeks: number): string => new Date(Date.parse(`${monday}T00:00:00Z`) - weeks * 7 * DAY_MS).toISOString().slice(0, 10);
