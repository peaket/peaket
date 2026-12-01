// 홈 구성 읽기·저장 유스케이스(F-03-5 OPS-410, openapi getOpsHomeLayout·putOpsHomeLayout).
// 저장은 If-Match(없으면 428, 다르면 412)와 사유를 요구하고, 판매 승인된 공연만 받는다.
// 이번 범위에서는 배너 이미지 업로드(banner-images)가 없어 배너가 하나라도 있으면 422다(계약의 '없는 이미지').
// 저장하면 감사 기록에 사유·전후 구성을 남기고, 홈 캐시 무효화는 best-effort로 부른다(실패해도 저장은 200).
import { ProblemError } from '@peaket/platform';
import {
  HOME_LAYOUT_ID,
  HomeLayoutRejected,
  homeLayoutView,
  normalizeHomeLayoutInput,
  normalizeReason,
  parseIfMatch,
  productionIdsOf,
  snapshotOf,
  type HomeBanner,
  type HomeLayoutActor,
  type HomeLayoutRecord,
  type HomeLayoutSaveInput,
  type HomeLayoutView,
  type HomeTheme,
} from '../domain/home-layout.js';
import type { HomeLayoutDeps } from '../domain/ports.js';

const preconditionRequired = (): ProblemError => new ProblemError({ type: 'precondition-required', status: 428, title: '고칠 판(If-Match)을 보내 주세요' });
const preconditionFailed = (): ProblemError => new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
const invalidBody = (reason: string): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail: reason });
const invalidPeriod = (ref: string): ProblemError =>
  new ProblemError({ type: 'home-layout-invalid-period', status: 422, title: '노출 끝은 시작 뒤여야 합니다', detail: ref });
const productionNotApproved = (productionId: string): ProblemError =>
  new ProblemError({ type: 'home-layout-production-not-approved', status: 422, title: '판매 승인된 공연만 넣을 수 있습니다', detail: productionId });
const imageUnknown = (ref: string): ProblemError =>
  new ProblemError({ type: 'home-banner-image-unknown', status: 422, title: '먼저 올린 배너 이미지만 쓸 수 있습니다', detail: ref });
const approvalsUnavailable = (): ProblemError =>
  new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', detail: 'production-approvals-unavailable', retryAfterSeconds: 5 });

export class HomeLayout {
  constructor(private readonly d: HomeLayoutDeps) {}

  async get(): Promise<HomeLayoutView> {
    return homeLayoutView(await this.d.store.get());
  }

  async save(input: HomeLayoutSaveInput, rawIfMatch: string | undefined, actor: HomeLayoutActor): Promise<HomeLayoutView> {
    const ifMatch = parseIfMatch(rawIfMatch);
    if (ifMatch === null) throw preconditionRequired();
    const current = await this.d.store.get();
    const currentVersion = current?.version ?? 0;
    // 헤더와 본문의 판이 모두 지금 판과 같아야 한다. 하나라도 다르면 다른 운영자가 먼저 저장한 것이다
    if (ifMatch !== currentVersion || input.version !== currentVersion) throw preconditionFailed();

    let banners: HomeBanner[];
    let themes: HomeTheme[];
    let reason: string;
    try {
      ({ banners, themes } = normalizeHomeLayoutInput(input));
      reason = normalizeReason(input.reason);
    } catch (e) {
      if (e instanceof HomeLayoutRejected) {
        if (e.problem === 'INVALID_PERIOD') throw invalidPeriod(e.ref);
        throw invalidBody(e.ref || e.problem.toLowerCase());
      }
      throw e;
    }

    await this.#assertApproved(productionIdsOf({ banners, themes }));
    // 배너 이미지를 확인할 곳이 아직 없다(POST /v1/ops/home-layout/banner-images가 이번 범위 밖). 그래서 배너 없는 구성만 저장한다
    if (banners.length > 0) throw imageUnknown('banners[0].imageId');

    const now = this.d.clock.now();
    const next: HomeLayoutRecord = {
      id: current?.id ?? HOME_LAYOUT_ID,
      version: currentVersion + 1,
      banners,
      themes,
      updatedBy: actor.accountId,
      updatedAtMs: now,
    };
    if (!(await this.d.store.save(next, currentVersion))) throw preconditionFailed();
    await this.d.audit.record({
      layoutId: next.id,
      actorId: actor.accountId,
      role: actor.role,
      version: next.version,
      previousVersion: currentVersion,
      reason,
      before: current ? snapshotOf(current) : null,
      after: snapshotOf(next),
      atMs: now,
    });
    await this.#invalidateHomeCache();
    return homeLayoutView(next);
  }

  /** 공연을 참조하지 않으면 확인 원천이 없어도 저장한다. 참조하면 원천이 없거나 실패할 때 503(닫힌 쪽)이다 */
  async #assertApproved(productionIds: readonly string[]): Promise<void> {
    if (productionIds.length === 0) return;
    if (!this.d.approvals) throw approvalsUnavailable();
    let approved: ReadonlySet<string>;
    try {
      approved = await this.d.approvals.approved(productionIds);
    } catch {
      throw approvalsUnavailable();
    }
    const missing = productionIds.find((id) => !approved.has(id));
    if (missing !== undefined) throw productionNotApproved(missing);
  }

  /** 홈 캐시 무효화는 best-effort다. 실패를 저장 실패로 바꾸지 않는다(openapi 설명) */
  async #invalidateHomeCache(): Promise<void> {
    if (!this.d.cache) return;
    try {
      await this.d.cache.invalidate();
    } catch (err) {
      try {
        this.d.warn?.({ event: 'home_cache_invalidate_failed', err: err instanceof Error ? err.name : 'unknown' }, '홈 구성 저장 뒤 홈 캐시를 비우지 못했다');
      } catch {
        // 로그 실패는 처리를 바꾸지 않는다
      }
    }
  }
}
