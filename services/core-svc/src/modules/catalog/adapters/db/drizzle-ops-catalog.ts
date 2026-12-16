// 관제 아티스트·공연장 찾기/만들기·다른 이름/공연장 고치기 저장소(core_ops, LCH-080 잔여·F-07-3).
// 찾기는 이름·다른 이름을 모두 읽어 유스케이스가 거르고, 만들기는 artist·place 행 하나를 넣는다.
// 고치기는 판(If-Match) 조건을 UPDATE에 함께 걸어 한 번만 성공시키고 search_alias를 전체 교체한다. 계좌·연락처는 이 경로에 없다.
// 감사 로그는 유스케이스가 남긴다.
import { Inject, Injectable } from '@nestjs/common';
import type { Database, DbTransaction } from '@peaket/platform';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { OpsArtistView, OpsPlaceView } from '../../domain/ops-catalog.js';
import type { OpsCatalogStore, OpsWriteResult } from '../../domain/ops-catalog-ports.js';
import { artist, place, production, searchAlias } from './schema.js';
import { OPS_DATABASE } from '../../domain/sale-config-ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** search_alias의 살아 있는 행을 지우고 새 목록을 넣는다. 옛 행은 removed_at으로 남겨 검색 이력을 보존한다. */
async function replaceAliases(tx: DbTransaction, kind: 'ARTIST' | 'PLACE' | 'PRODUCTION', targetId: string, aliases: readonly string[], actorId: string, reason: string, now: Date): Promise<void> {
  await tx.update(searchAlias).set({ removedAt: now }).where(and(eq(searchAlias.targetKind, kind), eq(searchAlias.targetId, targetId), isNull(searchAlias.removedAt)));
  if (aliases.length > 0) {
    await tx
      .insert(searchAlias)
      .values(aliases.map((alias) => ({ id: randomUUID(), targetKind: kind, targetId, alias, source: 'OPERATOR', createdBy: actorId, reason })))
      .onConflictDoNothing();
  }
}

@Injectable()
export class DrizzleOpsCatalog implements OpsCatalogStore {
  constructor(@Inject(OPS_DATABASE) private readonly db: Database) {}

  async allArtists(): Promise<OpsArtistView[]> {
    const [rows, aliases] = await Promise.all([
      this.db.db.select({ id: artist.id, name: artist.name, version: artist.version }).from(artist).orderBy(asc(artist.name), asc(artist.id)),
      this.db.db
        .select({ targetId: searchAlias.targetId, alias: searchAlias.alias })
        .from(searchAlias)
        .where(and(eq(searchAlias.targetKind, 'ARTIST'), isNull(searchAlias.removedAt)))
        .orderBy(asc(searchAlias.alias)),
    ]);
    const byTarget = new Map<string, string[]>();
    for (const a of aliases) byTarget.set(a.targetId, [...(byTarget.get(a.targetId) ?? []), a.alias]);
    return rows.map((r) => ({ artistId: r.id, name: r.name, version: r.version, aliases: byTarget.get(r.id) ?? [] }));
  }

  async allPlaces(): Promise<OpsPlaceView[]> {
    const [rows, aliases] = await Promise.all([
      this.db.db
        .select({ id: place.id, name: place.name, address: place.address, region: place.region, status: place.status, version: place.version })
        .from(place)
        .orderBy(asc(place.name), asc(place.id)),
      this.db.db
        .select({ targetId: searchAlias.targetId, alias: searchAlias.alias })
        .from(searchAlias)
        .where(and(eq(searchAlias.targetKind, 'PLACE'), isNull(searchAlias.removedAt)))
        .orderBy(asc(searchAlias.alias)),
    ]);
    const byTarget = new Map<string, string[]>();
    for (const a of aliases) byTarget.set(a.targetId, [...(byTarget.get(a.targetId) ?? []), a.alias]);
    return rows.map((r) => ({ placeId: r.id, name: r.name, address: r.address, region: r.region, status: r.status as 'ACTIVE' | 'CLOSED', version: r.version, aliases: byTarget.get(r.id) ?? [] }));
  }

  async createArtist(input: { id: string; name: string; actorId: string }): Promise<void> {
    await this.db.db.insert(artist).values({ id: input.id, name: input.name, createdBy: input.actorId });
  }

  async createPlace(input: { id: string; name: string; address: string; region: string; actorId: string }): Promise<void> {
    await this.db.db.insert(place).values({ id: input.id, name: input.name, address: input.address, region: input.region, status: 'ACTIVE', createdBy: input.actorId });
  }

  async existingArtistIds(ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.db.select({ id: artist.id }).from(artist).where(inArray(artist.id, [...ids]));
    return rows.map((r) => r.id);
  }

  async placeUsable(placeId: string): Promise<boolean> {
    const [row] = await this.db.db.select({ id: place.id }).from(place).where(and(eq(place.id, placeId), eq(place.status, 'ACTIVE'))).limit(1);
    return row !== undefined;
  }

  async updateArtistAliases(input: { artistId: string; aliases: readonly string[]; actorId: string; reason: string; expectedVersion: number; now: Date }): Promise<OpsWriteResult> {
    if (!UUID.test(input.artistId)) return 'not-found';
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ id: artist.id, version: artist.version }).from(artist).where(eq(artist.id, input.artistId));
      if (!row) return 'not-found';
      if (row.version !== input.expectedVersion) return { status: 'precondition-failed', version: row.version };
      const version = row.version + 1;
      const changed = await tx.update(artist).set({ version }).where(and(eq(artist.id, input.artistId), eq(artist.version, input.expectedVersion))).returning({ version: artist.version });
      if (!changed[0]) return { status: 'precondition-failed', version: row.version };
      await replaceAliases(tx, 'ARTIST', input.artistId, input.aliases, input.actorId, input.reason, input.now);
      return { status: 'ok', version };
    });
  }

  async updatePlaceAliases(input: { placeId: string; aliases: readonly string[]; actorId: string; reason: string; expectedVersion: number; now: Date }): Promise<OpsWriteResult> {
    if (!UUID.test(input.placeId)) return 'not-found';
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ id: place.id, version: place.version }).from(place).where(eq(place.id, input.placeId));
      if (!row) return 'not-found';
      if (row.version !== input.expectedVersion) return { status: 'precondition-failed', version: row.version };
      const version = row.version + 1;
      const changed = await tx.update(place).set({ version }).where(and(eq(place.id, input.placeId), eq(place.version, input.expectedVersion))).returning({ version: place.version });
      if (!changed[0]) return { status: 'precondition-failed', version: row.version };
      await replaceAliases(tx, 'PLACE', input.placeId, input.aliases, input.actorId, input.reason, input.now);
      return { status: 'ok', version };
    });
  }

  async updatePlace(input: {
    placeId: string;
    name?: string;
    address?: string;
    region?: string;
    status?: 'ACTIVE' | 'CLOSED';
    keepOldNameAsAlias: boolean;
    aliases: readonly string[];
    actorId: string;
    reason: string;
    expectedVersion: number;
    now: Date;
  }): Promise<OpsWriteResult> {
    if (!UUID.test(input.placeId)) return 'not-found';
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ id: place.id, name: place.name, version: place.version }).from(place).where(eq(place.id, input.placeId));
      if (!row) return 'not-found';
      if (row.version !== input.expectedVersion) return { status: 'precondition-failed', version: row.version };
      // 보낸 칸만 바꾼다. 아무 칸도 보내지 않았으면 판을 올리지 않고 지금 판을 그대로 돌려준다.
      const nameChanged = input.name !== undefined && input.name !== row.name;
      const next = {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.region !== undefined ? { region: input.region } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      };
      if (Object.keys(next).length === 0) return { status: 'ok', version: row.version };
      const version = row.version + 1;
      const changed = await tx.update(place).set({ ...next, version }).where(and(eq(place.id, input.placeId), eq(place.version, input.expectedVersion))).returning({ version: place.version });
      if (!changed[0]) return { status: 'precondition-failed', version: row.version };
      if (nameChanged) {
        const wanted = new Set(input.aliases);
        if (input.keepOldNameAsAlias) wanted.add(row.name);
        else wanted.delete(row.name);
        await replaceAliases(tx, 'PLACE', input.placeId, [...wanted], input.actorId, input.reason, input.now);
      }
      return { status: 'ok', version };
    });
  }

  async updateProductionAliases(input: { productionId: string; aliases: readonly string[]; actorId: string; reason: string; expectedVersion: number; now: Date }): Promise<OpsWriteResult> {
    if (!UUID.test(input.productionId)) return 'not-found';
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ id: production.id, version: production.version }).from(production).where(eq(production.id, input.productionId));
      if (!row) return 'not-found';
      if (row.version !== input.expectedVersion) return { status: 'precondition-failed', version: row.version };
      const version = row.version + 1;
      const changed = await tx.update(production).set({ version }).where(and(eq(production.id, input.productionId), eq(production.version, input.expectedVersion))).returning({ version: production.version });
      if (!changed[0]) return { status: 'precondition-failed', version: row.version };
      await replaceAliases(tx, 'PRODUCTION', input.productionId, input.aliases, input.actorId, input.reason, input.now);
      return { status: 'ok', version };
    });
  }
}
