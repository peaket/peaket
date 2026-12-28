// 홈 구성 표의 고치기(SCR-068 [홈 구성], d5 §7.16): 새 줄, 순서 바꾸기, 공연 ID를 고친 줄의 재판정. 값만 다루고 화면은 connected/Home*가 그린다.
import { homeItemStatus, type BannerView, type HomeContext, type ThemeView } from './home-layout';

/**
 * 판매 승인 목록(불러올 때 읽은 값). 공연 ID를 고치면 이 목록으로 그 줄을 다시 판정해 승인 전이면 '노출 안 됨'으로 게시를 막는다(d5 §7.16, TR-07).
 * 없으면 고칠 때 다시 판정하지 않는다
 */
export type HomeApproval = Pick<HomeContext, 'approvedProductionIds' | 'cancelledProductionIds'>;

/** 새 줄의 노출 기간 */
const NEW_ITEM_DAYS = 7;
const DAY_MS = 86_400_000;

/** 줄의 상태를 승인 목록으로 다시 정한다(불러올 때와 같은 판정). 고친 공연이나 기간이 없거나 목록이 없으면 그대로 둔다 */
function judged<T extends BannerView | ThemeView>(item: T, productionIds: readonly string[] | undefined, approval: HomeApproval | undefined): T {
  if (productionIds === undefined || !approval) return item;
  const { status, reason } = homeItemStatus(productionIds, { nowMs: Date.now(), ...approval }, item.displayFrom, item.displayUntil);
  const { reason: _old, ...rest } = item;
  return { ...rest, status, ...(reason ? { reason } : {}) } as T;
}

/** 표시 상태(게시 중·예정·끝남·노출 안 됨)는 공연과 기간이 정한다 */
const isRejudged = (patch: Partial<BannerView & ThemeView>): boolean => 'productionId' in patch || 'productionIds' in patch || 'displayFrom' in patch || 'displayUntil' in patch;

export function patchBanner(banners: readonly BannerView[], index: number, patch: Partial<BannerView>, approval?: HomeApproval): BannerView[] {
  return banners.map((b, i) => {
    if (i !== index) return b;
    const next = { ...b, ...patch };
    return judged(next, isRejudged(patch) ? [next.productionId] : undefined, approval);
  });
}

export function patchTheme(themes: readonly ThemeView[], index: number, patch: Partial<ThemeView>, approval?: HomeApproval): ThemeView[] {
  return themes.map((t, i) => {
    if (i !== index) return t;
    const next = { ...t, ...patch };
    return judged(next, isRejudged(patch) ? next.productionIds : undefined, approval);
  });
}

/** 줄의 자리. 저장된 것은 서버 ID로, 새 줄은 화면용 번호로 가린다(차례를 바꾸거나 지워도 같은 줄이다) */
export const bannerKey = (b: BannerView): string => b.bannerId ?? b.draftKey ?? '';
export const themeKey = (t: ThemeView): string => t.themeId ?? t.draftKey ?? '';

export const removeItem = <T>(items: readonly T[], index: number): T[] => items.filter((_, i) => i !== index);

/** 한 칸 옮긴 새 목록. 끝을 넘으면 차례가 그대로다 */
export function moveItem<T>(items: readonly T[], index: number, delta: -1 | 1): T[] {
  const next = [...items];
  const to = index + delta;
  if (to < 0 || to >= next.length) return next;
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

const newItem = () => ({
  draftKey: crypto.randomUUID(),
  displayFrom: new Date().toISOString(),
  displayUntil: new Date(Date.now() + NEW_ITEM_DAYS * DAY_MS).toISOString(),
  status: '노출 안 됨' as const,
  reason: '공연을 고르면 정해집니다',
});

export const newBanner = (): BannerView => ({ productionId: '', imageId: '', alt: '', title: '', subtitle: '', ...newItem() });
export const newTheme = (): ThemeView => ({ name: '', productionIds: [], ...newItem() });
