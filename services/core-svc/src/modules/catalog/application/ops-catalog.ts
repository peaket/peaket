// 유스케이스: 관제 아티스트·공연장 찾기와 만들기(LCH-080 잔여, openapi listOpsArtists·createOpsArtist·listOpsPlaces·createOpsPlace).
// 찾기는 이름·다른 이름·초성, 만들기는 정규화 이름이 같은 대상이 있으면 409와 기존 ID를 준다(같은 대상이 둘로 갈라지지 않게).
// 만든 사람·사유는 감사 로그 한 줄로 남긴다(계좌·연락처 같은 개인정보는 없다).
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, ProblemError, type PlatformLogger } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import {
  artistExists,
  checkedAliases,
  checkedPlacePatch,
  decodeOpsCursor,
  invalidBody,
  invalidQuery,
  OPS_ARTIST_ALIASES_MAX,
  OPS_LIST_DEFAULT,
  OPS_LIST_MAX,
  OPS_NAME_MAX,
  OPS_PLACE_ALIASES_MAX,
  OPS_PRODUCTION_ALIASES_MAX,
  OPS_QUERY_MAX,
  OPS_QUERY_MIN,
  OPS_REASON_MAX,
  OpsCatalogProblem,
  pageOf,
  placeExists,
  sameName,
  samePlace,
  type OpsArtistView,
  type OpsPlaceView,
} from '../domain/ops-catalog.js';
import { OPS_CATALOG_STORE, type OpsCatalogStore, type OpsWriteResult } from '../domain/ops-catalog-ports.js';
import { PRODUCTION_SEARCH_SYNC, type ProductionSearchSync } from '../domain/search.js';
import { versionOfEtag } from '../domain/seatmap-layout.js';
import { notFound, preconditionFailed } from './problems.js';

export interface OpsListInput {
  q: string;
  cursor?: string | undefined;
  limit?: number | undefined;
}

export interface OpsPage<T> {
  items: T[];
  nextCursor: string | null;
}

const listLimits = (q: OpsListInput): { limit: number; cursor: ReturnType<typeof decodeOpsCursor> } => {
  const text = q.q.trim();
  if (text.length < OPS_QUERY_MIN || text.length > OPS_QUERY_MAX) throw invalidQuery(`q는 ${OPS_QUERY_MIN}~${OPS_QUERY_MAX}자여야 합니다`);
  const limit = q.limit ?? OPS_LIST_DEFAULT;
  if (!Number.isInteger(limit) || limit < 1 || limit > OPS_LIST_MAX) throw invalidQuery(`limit은 1~${OPS_LIST_MAX} 사이 정수여야 합니다`);
  const cursor = q.cursor === undefined ? undefined : decodeOpsCursor(q.cursor);
  if (q.cursor !== undefined && cursor === undefined) throw invalidQuery('커서가 올바르지 않습니다');
  return { limit, cursor };
};

const textOf = (value: string, max: number): string => {
  const v = value.trim();
  if (v.length < 1 || v.length > max) throw invalidBody(`값은 1~${max}자여야 합니다`);
  return v;
};

@Injectable()
export class OpsCatalog {
  constructor(
    @Inject(OPS_CATALOG_STORE) private readonly store: OpsCatalogStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PRODUCTION_SEARCH_SYNC) private readonly searchSync?: ProductionSearchSync,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  async listArtists(q: OpsListInput): Promise<OpsPage<OpsArtistView>> {
    return this.mapped(async () => {
      const { limit, cursor } = listLimits(q);
      const rows = await this.store.allArtists();
      const page = pageOf(rows.map((a) => ({ ...a, id: a.artistId })), q.q.trim(), limit, cursor);
      return { items: page.rows.map(({ id: _id, ...a }) => a), nextCursor: page.nextCursor };
    });
  }

  async listPlaces(q: OpsListInput): Promise<OpsPage<OpsPlaceView>> {
    return this.mapped(async () => {
      const { limit, cursor } = listLimits(q);
      const rows = await this.store.allPlaces();
      const page = pageOf(rows.map((p) => ({ ...p, id: p.placeId })), q.q.trim(), limit, cursor);
      return { items: page.rows.map(({ id: _id, ...p }) => p), nextCursor: page.nextCursor };
    });
  }

  async createArtist(input: { name: string; reason: string; actorId: string }): Promise<{ artistId: string }> {
    return this.mapped(async () => {
      const name = textOf(input.name, OPS_NAME_MAX);
      const reason = textOf(input.reason, OPS_REASON_MAX);
      const duplicate = (await this.store.allArtists()).find((a) => sameName(a.name, name));
      if (duplicate) throw artistExists(duplicate.artistId);
      const artistId = randomUUID();
      await this.store.createArtist({ id: artistId, name, actorId: input.actorId });
      this.logger?.info({ event: 'ops_artist_created', artistId, actorId: input.actorId, reason }, '운영자가 아티스트를 만들었다');
      return { artistId };
    });
  }

  async createPlace(input: { name: string; address: string; region: string; reason: string; actorId: string }): Promise<{ placeId: string }> {
    return this.mapped(async () => {
      const name = textOf(input.name, OPS_NAME_MAX);
      const address = textOf(input.address, 200);
      const region = textOf(input.region, OPS_NAME_MAX);
      const reason = textOf(input.reason, OPS_REASON_MAX);
      const duplicate = (await this.store.allPlaces()).find((p) => samePlace(p, { name, address }));
      if (duplicate) throw placeExists(duplicate.placeId);
      const placeId = randomUUID();
      await this.store.createPlace({ id: placeId, name, address, region, actorId: input.actorId });
      this.logger?.info({ event: 'ops_place_created', placeId, actorId: input.actorId, reason }, '운영자가 공연장을 만들었다');
      return { placeId };
    });
  }

  /** 도메인 오류를 openapi problem type으로 바꾼다(유스케이스 층의 다른 파일과 같은 꼴) */
  private async mapped<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof OpsCatalogProblem) {
        throw new ProblemError({ type: err.type, status: err.status, title: err.title, ...(err.detail !== undefined ? { detail: err.detail } : {}), extensions: err.extensions });
      }
      throw err;
    }
  }

  /** 다른 이름 배치(putOpsArtistAliases). If-Match가 없으면 428, 모양이 틀리거나 판이 다르면 412다. */
  async updateArtistAliases(artistId: string, input: { aliases: readonly string[]; reason: string; ifMatch: string | undefined; actorId: string }): Promise<{ version: number }> {
    return this.mapped(async () => {
      const expected = this.expectedVersion(input.ifMatch);
      const aliases = checkedAliases(input.aliases, OPS_ARTIST_ALIASES_MAX);
      const reason = textOf(input.reason, OPS_REASON_MAX);
      const out = await this.store.updateArtistAliases({ artistId, aliases, actorId: input.actorId, reason, expectedVersion: expected, now: new Date(this.clock.now()) });
      return this.written(out, { event: 'ops_artist_aliases_updated', artistId, actorId: input.actorId, reason });
    });
  }

  /** 공연장 다른 이름 배치(putOpsPlaceAliases). */
  async updatePlaceAliases(placeId: string, input: { aliases: readonly string[]; reason: string; ifMatch: string | undefined; actorId: string }): Promise<{ version: number }> {
    return this.mapped(async () => {
      const expected = this.expectedVersion(input.ifMatch);
      const aliases = checkedAliases(input.aliases, OPS_PLACE_ALIASES_MAX);
      const reason = textOf(input.reason, OPS_REASON_MAX);
      const out = await this.store.updatePlaceAliases({ placeId, aliases, actorId: input.actorId, reason, expectedVersion: expected, now: new Date(this.clock.now()) });
      return this.written(out, { event: 'ops_place_aliases_updated', placeId, actorId: input.actorId, reason });
    });
  }

  /**
   * 공연장 고치기(updateOpsPlace). 이름을 바꾸면 `keepOldNameAsAlias`(기본 true)에 따라 옛 이름을 다른 이름으로 남긴다.
   * 다른 이름은 지금 목록을 기준으로 전체 교체한다.
   */
  async updatePlace(
    placeId: string,
    input: {
      name?: string;
      address?: string;
      region?: string;
      status?: 'ACTIVE' | 'CLOSED';
      keepOldNameAsAlias?: boolean;
      reason: string;
      ifMatch: string | undefined;
      actorId: string;
    },
  ): Promise<{ version: number }> {
    return this.mapped(async () => {
      const expected = this.expectedVersion(input.ifMatch);
      const reason = textOf(input.reason, OPS_REASON_MAX);
      const patch = checkedPlacePatch({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.region !== undefined ? { region: input.region } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      });
      const current = (await this.store.allPlaces()).find((p) => p.placeId === placeId);
      if (!current) throw notFound();
      const keep = input.keepOldNameAsAlias ?? true;
      let aliases = current.aliases;
      if (patch.name !== undefined && patch.name !== current.name) {
        const wanted = new Set(aliases);
        if (keep) wanted.add(current.name);
        else wanted.delete(current.name);
        aliases = checkedAliases([...wanted], OPS_PLACE_ALIASES_MAX);
      }
      const out = await this.store.updatePlace({ placeId, ...patch, keepOldNameAsAlias: keep, aliases, actorId: input.actorId, reason, expectedVersion: expected, now: new Date(this.clock.now()) });
      return this.written(out, { event: 'ops_place_updated', placeId, actorId: input.actorId, reason });
    });
  }

  /** 공연 다른 이름 배치(putOpsProductionAliases). 고친 뒤 검색 읽기 모델을 다시 쓴다(실패는 경고만). */
  async updateProductionAliases(productionId: string, input: { aliases: readonly string[]; reason: string; ifMatch: string | undefined; actorId: string }): Promise<{ version: number }> {
    return this.mapped(async () => {
      const expected = this.expectedVersion(input.ifMatch);
      const aliases = checkedAliases(input.aliases, OPS_PRODUCTION_ALIASES_MAX);
      const reason = textOf(input.reason, OPS_REASON_MAX);
      const now = new Date(this.clock.now());
      const out = await this.store.updateProductionAliases({ productionId, aliases, actorId: input.actorId, reason, expectedVersion: expected, now });
      if (typeof out === 'object' && out.status === 'ok') {
        try {
          await this.searchSync?.syncProduction(productionId, now);
        } catch (e) {
          this.logger?.warn({ event: 'search_sync_failed', productionId, err: e instanceof Error ? e.name : 'unknown' }, '공연 다른 이름 변경의 검색 읽기 모델 쓰기에 실패했다(1분 정리가 다시 맞춘다)');
        }
      }
      return this.written(out, { event: 'ops_production_aliases_updated', productionId, actorId: input.actorId, reason });
    });
  }

  /** If-Match(강한 ETag `"N"`)를 판 번호로 푼다. 없으면 428, 모양이 틀리면 412다(다른 고치기와 같다). */
  private expectedVersion(ifMatch: string | undefined): number {
    if (ifMatch === undefined) throw new ProblemError({ type: 'precondition-required', status: 428, title: '고칠 판(If-Match)을 보내 주세요' });
    const version = versionOfEtag(ifMatch);
    if (version === undefined) throw preconditionFailed();
    return version;
  }

  private written(out: OpsWriteResult, log: Record<string, unknown>): { version: number } {
    if (out === 'not-found') throw notFound();
    if (out.status === 'precondition-failed') throw preconditionFailed();
    this.logger?.info(log, '운영자가 다른 이름·공연장을 고쳤다');
    return { version: out.version };
  }

  /** 승인 연결 검사: 아티스트 ID 존재·공연장 사용 가능. 없으면 undefined */
  async linkageSupport(artistIds: readonly string[], placeId: string | undefined): Promise<{ existingArtists: Set<string>; placeUsable: boolean }> {
    const [existing, placeUsable] = await Promise.all([
      this.store.existingArtistIds(artistIds),
      placeId === undefined ? Promise.resolve(true) : this.store.placeUsable(placeId),
    ]);
    return { existingArtists: new Set(existing), placeUsable };
  }
}
