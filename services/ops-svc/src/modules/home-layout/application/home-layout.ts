// 홈 구성 읽기·저장 유스케이스(F-03-5 OPS-410, openapi getOpsHomeLayout·putOpsHomeLayout).
// 저장은 If-Match(없으면 428, 다르면 412)와 사유를 요구한다. 순서는 ① 로컬 home_layout 저장 ② core-svc 게시
// ③ core가 같은 호출 안에서 홈 캐시(home 태그)를 무효화하는 것이다. 게시가 내용을 거절하면 계약의 422로 바꾼다.
// 게시 주소가 없으면(PEAKET_CORE_GRPC_URL 없음) 저장은 200으로 두고 로그만 남긴다. 계약 밖 필드는 만들지 않는다.
// 정본: openapi HomeLayout·HomeLayoutInput, proto CatalogAdminService.PublishHomeLayout·HomeLayoutProblem, docs/data.md home_layout.
import { ProblemError } from '@peaket/platform';
import {
  HOME_LAYOUT_ID,
  HomeLayoutRejected,
  homeLayoutView,
  normalizeHomeLayoutInput,
  normalizeReason,
  parseIfMatch,
  snapshotOf,
  type HomeBanner,
  type HomeLayoutActor,
  type HomeLayoutRecord,
  type HomeLayoutSaveInput,
  type HomeLayoutView,
  type HomeTheme,
} from '../domain/home-layout.js';
import type { HomeLayoutDeps, HomeLayoutPublishIssue } from '../domain/ports.js';

const preconditionRequired = (): ProblemError => new ProblemError({ type: 'precondition-required', status: 428, title: '고칠 판(If-Match)을 보내 주세요' });
const preconditionFailed = (): ProblemError => new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
const invalidBody = (reason: string): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail: reason });
const invalidPeriod = (ref: string): ProblemError =>
  new ProblemError({ type: 'home-layout-invalid-period', status: 422, title: '노출 끝은 시작 뒤여야 합니다', detail: ref });
const productionNotApproved = (productionId: string): ProblemError =>
  new ProblemError({ type: 'home-layout-production-not-approved', status: 422, title: '판매 승인된 공연만 넣을 수 있습니다', detail: productionId });
const imageUnknown = (ref: string): ProblemError =>
  new ProblemError({ type: 'home-banner-image-unknown', status: 422, title: '먼저 올린 배너 이미지만 쓸 수 있습니다', detail: ref });
const invalidContent = (): ProblemError =>
  new ProblemError({ type: 'home-layout-invalid-content', status: 422, title: '홈 구성이 규칙에 맞지 않습니다' });
const publishUnavailable = (): ProblemError =>
  new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', detail: 'home-layout-publish-unavailable', retryAfterSeconds: 5 });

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

    const now = this.d.clock.now();
    const next: HomeLayoutRecord = {
      id: current?.id ?? HOME_LAYOUT_ID,
      version: currentVersion + 1,
      banners,
      themes,
      updatedBy: actor.accountId,
      updatedAtMs: now,
    };
    // ① 로컬 저장. 판매 승인·이미지 확인은 core 게시가 한다(같은 오류를 두 곳에서 만들지 않는다)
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
    // ② core 게시(+③ core가 홈 캐시 무효화). 거절이면 계약의 422·412로 바꾼다
    await this.#publish(next, reason, actor, currentVersion);
    return homeLayoutView(next);
  }

  async #publish(next: HomeLayoutRecord, reason: string, actor: HomeLayoutActor, expectedVersion: number): Promise<void> {
    if (!this.d.publisher) {
      this.#warn({ event: 'home_layout_publish_unwired', version: next.version }, 'core-svc 게시 주소가 없어 홈 구성을 로컬에만 저장했다');
      return;
    }
    let out;
    try {
      out = await this.d.publisher.publish({
        requestId: `${next.id}:${next.version}`,
        expectedVersion,
        banners: next.banners,
        themes: next.themes,
        reason,
        actedBy: actor.accountId,
      });
    } catch (err) {
      this.#warn({ event: 'home_layout_publish_failed', version: next.version, err: err instanceof Error ? err.name : 'unknown' }, 'core-svc 홈 구성 게시 호출에 실패했다');
      throw publishUnavailable();
    }
    if (out.result === 'APPLIED') return;
    if (out.result === 'VERSION_MISMATCH') throw preconditionFailed();
    const issue = out.issues[0];
    this.#warn(
      { event: 'home_layout_publish_rejected', version: next.version, problem: issue?.problem, refId: issue?.refId },
      'core-svc가 홈 구성 게시를 거절했다',
    );
    throw problemOf(issue);
  }

  #warn(o: Record<string, unknown>, msg: string): void {
    try {
      this.d.warn?.(o, msg);
    } catch {
      // 로그 실패는 처리를 바꾸지 않는다
    }
  }
}

function problemOf(issue: HomeLayoutPublishIssue | undefined): ProblemError {
  if (issue === undefined) return invalidContent();
  switch (issue.problem) {
    case 'PRODUCTION_NOT_APPROVED':
      return productionNotApproved(issue.refId);
    case 'IMAGE_NOT_FOUND':
      return imageUnknown(issue.refId);
    case 'INVALID_PERIOD':
      return invalidPeriod(issue.refId);
  }
}
