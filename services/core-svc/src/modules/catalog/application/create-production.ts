// 유스케이스: 공연 등록(openapi POST /v1/partner/productions, ADR-0198 결정 1·2·4, BUILD_ORDER HOT-171).
// 판정 순서: 회차마다 일정·정렬(422) → 공연장·아티스트가 있는지(404) → 회차마다 정비 창·오픈 간격(409) → 쓰기.
// 모든 판정을 한 번만 하는 쓰기 안에서 한다(같은 요청을 다시 보내면 판정 없이 처음 결과를 돌려준다. 그사이 오픈 시각이 지나도 같은 답).
// 좌석맵을 함께 보내면 같은 트랜잭션에 저장한다. 좌석맵이 틀렸거나 팬 파일을 쓰지 못하면 공연도 만들지 않는다(ADR-0637).
// 대형 공연 30분 경고(warnings)는 공연 규모 칸이 생기는 판매 승인 단계(LCH-080)부터 나온다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock, uuidv7 } from '@peaket/platform';
import { CATALOG_REPOSITORY, type CatalogRepository, type NewProduction, type RegistrationTx, type RequestOnce } from '../domain/ports.js';
import { type DescriptionDoc, descriptionText, type KopisFields } from '../domain/description.js';
import type { Genre } from '../domain/production.js';
import type { EventDraft } from '../domain/registration.js';
import type { LayoutInput } from '../domain/seatmap-layout.js';
import { FirstSeatmap, type PreparedSeatmap } from './first-seatmap.js';
import { notFound, productionYouthHarmful } from './problems.js';
import { assertDraft, assertOpenSlot } from './schedule-checks.js';

export interface ProductionInput {
  title: string;
  genre: Genre;
  /** 청소년 유해 공연인지의 답(ADR-0584). 화면은 늘 묻는다 */
  youthHarmful?: boolean;
  ageRating?: string;
  runningMinutes?: number;
  placeId?: string;
  newPlace?: { name: string; address: string };
  /** 칸마다 artistId와 name 가운데 하나(받는 층이 확인했다) */
  artists: ({ artistId: string } | { name: string })[];
  aliases: string[];
  description?: DescriptionDoc;
  kopisFields?: KopisFields;
  events: EventDraft[];
  /** 첫 좌석맵과 가격 등급. 없으면 좌석맵 없이 등록한다 */
  seatmap?: LayoutInput;
}

export interface OpenWarning {
  eventIndex: number;
  code: 'LARGE_SHOW_NEAR';
  suggestedOpenAt: string;
}

export interface ProductionCreated {
  productionId: string;
  eventIds: string[];
  warnings: OpenWarning[];
}

@Injectable()
export class CreateProduction {
  constructor(
    @Inject(CATALOG_REPOSITORY) private readonly repo: CatalogRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly firstSeatmap: FirstSeatmap,
  ) {}

  async run(c: { tenantId: string; accountId: string; input: ProductionInput; once: RequestOnce }): Promise<ProductionCreated> {
    if (c.input.youthHarmful === true) throw productionYouthHarmful();
    const productionId = uuidv7(this.clock);
    const events = c.input.events.map((e) => ({ ...e, id: uuidv7(this.clock) }));
    const seatmap = c.input.seatmap ? await this.firstSeatmap.prepare(c.input.seatmap, events.map((e) => e.id)) : undefined;
    let hasWritten = false;
    try {
      const created = await this.repo.registerOnce(c.once, c.tenantId, async (tx) => {
        await this.#assertRegistrable(tx, c.input, productionId, seatmap);
        await tx.insertProduction(this.#newProduction(c, productionId, events, seatmap));
        hasWritten = true;
        return { productionId, eventIds: events.map((e) => e.id), warnings: [] };
      });
      // 같은 요청을 다시 보내 처음 결과를 돌려받았다. 이번에 쓴 파일은 쓸 곳이 없다
      if (seatmap && created.productionId !== productionId) await this.firstSeatmap.discard(seatmap);
      return created;
    } catch (e) {
      if (seatmap && hasWritten) this.firstSeatmap.keepUnknown(seatmap);
      else if (seatmap) await this.firstSeatmap.discard(seatmap);
      throw e;
    }
  }

  async #assertRegistrable(tx: RegistrationTx, input: ProductionInput, productionId: string, seatmap: PreparedSeatmap | undefined): Promise<void> {
    const now = new Date(this.clock.now());
    input.events.forEach((e, i) => assertDraft(e, i, now, input.runningMinutes));
    if (input.placeId !== undefined && !(await tx.placeExists(input.placeId))) throw notFound();
    const wanted = input.artists.flatMap((a) => ('artistId' in a ? [a.artistId] : []));
    if (wanted.length > 0 && (await tx.existingArtists(wanted)).length !== new Set(wanted).size) throw notFound();
    if (seatmap) await this.firstSeatmap.assertTemplate(tx, seatmap);
    for (const [i, e] of input.events.entries()) await assertOpenSlot(tx, e, i, productionId);
  }

  #newProduction(c: { tenantId: string; accountId: string; input: ProductionInput }, id: string, events: NewProduction['events'], seatmap: PreparedSeatmap | undefined): NewProduction {
    const { input } = c;
    // 내용 없는 문서는 설명이 없는 것이다(ADR-0244)
    const text = input.description ? descriptionText(input.description).trim() : '';
    return {
      id,
      promoterId: c.tenantId,
      title: input.title,
      genre: input.genre,
      ...(input.youthHarmful === false ? { youthHarmlessDeclaredAt: new Date(this.clock.now()) } : {}),
      ...(input.ageRating !== undefined ? { ageRating: input.ageRating } : {}),
      ...(input.runningMinutes !== undefined ? { runningMinutes: input.runningMinutes } : {}),
      ...(text ? { description: text, descriptionDoc: input.description as DescriptionDoc } : {}),
      ...(input.kopisFields ? { kopisFields: input.kopisFields } : {}),
      ...(input.placeId !== undefined ? { placeId: input.placeId } : {}),
      ...(input.newPlace ? { requestedPlace: input.newPlace } : {}),
      artists: input.artists.flatMap((a, i) => ('artistId' in a ? [{ artistId: a.artistId, sortOrder: i }] : [])),
      requestedArtists: input.artists.flatMap((a, i) => ('name' in a ? [{ name: a.name, sortOrder: i }] : [])),
      aliases: input.aliases.map((alias) => ({ id: uuidv7(this.clock), alias })),
      events,
      ...(seatmap ? { seatmap: seatmap.layout } : {}),
      createdBy: c.accountId,
    };
  }
}
