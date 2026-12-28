// 유스케이스 조각: 공연을 등록할 때 함께 저장하는 첫 좌석맵(ADR-0637). 등록과 한 트랜잭션이라 좌석맵을 저장할 수 없으면 공연도 생기지 않는다.
// 차례: 본문 검사(422) → 좌석 ID 매기기 → 회차마다 팬 좌석맵 파일 쓰기(실패하면 503) → [등록 트랜잭션] 틀 확인(422)과 행 쓰기 → 실패하면 쓴 파일 지우기.
// 새 공연이라 앞 판·승인 이력·판매 중 잠금이 없다. 그 판정은 이미 있는 공연의 저장(seatmap-layouts.ts)에만 있다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, deadlineExceeded, PLATFORM_LOGGER, type PlatformLogger, requestContext, uuidv7 } from '@peaket/platform';
import type { FirstLayout, RegistrationTx } from '../domain/ports.js';
import { assignSeatIds, draftOf, fanFile, fanFileBytes, fanFileKey, focusToSave, type LayoutInput, publishBudget, PUBLISH_RETRY_AFTER_S } from '../domain/seatmap-layout.js';
import { FanFilePublisher, PublishFailed } from './fan-file-publisher.js';
import { featureOff, seatmapInvalid, seatmapPublishUnavailable } from './problems.js';

const FIRST_VERSION = 1;

/** 팬 파일까지 쓴 첫 좌석맵. 등록이 끝나지 않으면 files를 지워야 한다 */
export interface PreparedSeatmap {
  layout: FirstLayout;
  files: readonly string[];
}

@Injectable()
export class FirstSeatmap {
  constructor(
    private readonly publisher: FanFilePublisher,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  /** 등록 트랜잭션을 열기 전에 부른다. 파일은 트랜잭션을 연 채 쓰지 않는다(ADR-0260 결정 5) */
  async prepare(body: LayoutInput, eventIds: readonly string[]): Promise<PreparedSeatmap> {
    // 새 공연에는 이어 쓸 등급이 없다. 보내지 않은 등급은 빈 목록으로 본다
    const draft = draftOf({ ...body, priceTiers: body.priceTiers ?? [] });
    if ('issues' in draft) throw seatmapInvalid(draft.issues);
    const { doc } = draft;
    const focus = focusToSave(body.autoAssignFocus, doc, undefined);
    const saved = {
      ...doc,
      sections: assignSeatIds(doc.sections, new Set(), () => uuidv7(this.clock)),
      ...(body.templateVenueId !== undefined ? { templateVenueId: body.templateVenueId } : {}),
      ...(focus ? { autoAssignFocus: focus } : {}),
    };
    const file = fanFile(saved, FIRST_VERSION);
    const files = file ? eventIds.map((id) => fanFileKey(id, FIRST_VERSION)) : [];
    if (file) await this.#publish(files, fanFileBytes(file));
    return { layout: { doc: saved, version: FIRST_VERSION, published: file !== undefined }, files };
  }

  /** 등록 트랜잭션 안에서만 볼 수 있는 판정: 고른 틀이 공개돼 있는가 */
  async assertTemplate(tx: RegistrationTx, { layout }: PreparedSeatmap): Promise<void> {
    const { templateVenueId } = layout.doc;
    if (templateVenueId === undefined || (await tx.templateOk(templateVenueId))) return;
    throw seatmapInvalid([{ line: 0, field: 'templateVenueId', code: 'TEMPLATE_INVALID' }]);
  }

  /** 등록하지 않았으므로 쓴 팬 파일을 지운다. 지우지 못한 것은 기록만 한다 */
  async discard({ files }: PreparedSeatmap): Promise<void> {
    this.#leftover(await this.publisher.remove(files));
  }

  /** 커밋됐는지 모르면 파일을 지우지 않는다. 커밋된 공연의 좌석맵 파일일 수 있다 */
  keepUnknown({ files }: PreparedSeatmap): void {
    this.logger?.warn({ event: 'seatmap_commit_unknown', version: FIRST_VERSION, files: files.length }, '공연 등록의 커밋 결과를 모른다(팬 파일을 남겼다)');
  }

  async #publish(files: readonly string[], bytes: Uint8Array): Promise<void> {
    const budgetMs = publishBudget(requestContext()?.deadline.remainingMs() ?? Number.POSITIVE_INFINITY);
    if (budgetMs === undefined) throw deadlineExceeded();
    try {
      await this.publisher.publish(files, bytes, { onLeftover: (count) => this.#leftover(count), budgetMs });
    } catch (e) {
      if (!(e instanceof PublishFailed)) throw e;
      this.logger?.warn({ event: 'seatmap_publish_failed', version: FIRST_VERSION, failed: e.failed, reason: e.reason, rounds: files.length }, '팬 좌석맵 파일을 쓰지 못해 공연을 등록하지 않았다');
      throw e.reason === 'off' ? featureOff() : seatmapPublishUnavailable(PUBLISH_RETRY_AFTER_S);
    }
  }

  #leftover(count: number): void {
    if (count > 0) this.logger?.warn({ event: 'seatmap_file_leftover', version: FIRST_VERSION, count }, '지우지 못한 팬 좌석맵 파일이 남았다');
  }
}
