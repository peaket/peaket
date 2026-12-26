// Drizzle 임시저장 저장소(파트너 경로, ADR-0607 결정 3·4, docs/data.md partner_draft).
// 파트너 전용 DB 사용자(core_partner)로 접속하고 트랜잭션마다 테넌트(app.tenant_id)를 건다. 모든 조건에 판매자와 계정을 함께 넣는다(행 보안은 판매자만 거르는 2차 방어).
// 목록은 내용(content)을 읽지 않는다. 큰 값은 행 밖에 따로 놓여 읽지 않으면 비용이 없다.
import { Inject, Injectable } from '@nestjs/common';
import type { Database, DbTransaction } from '@peaket/platform';
import { and, asc, count, desc, eq, isNotNull, isNull, ne, notInArray, sql } from 'drizzle-orm';
import { DRAFT_IMAGES_MAX, DRAFTS_PER_ACCOUNT, type DraftOwner, type DraftWrite, type PartnerDraftHead, type PartnerDraftImage, type PartnerDraftImageLeftovers, type PartnerDraftStore, type PartnerDraftValue } from '../../domain/partner-draft.js';
import { PARTNER_DATABASE } from './drizzle-catalog-repository.js';
import { partnerDraft, partnerDraftImage } from './schema.js';

const HEAD = {
  draftId: partnerDraft.id,
  title: partnerDraft.title,
  step: partnerDraft.step,
  productionId: partnerDraft.productionId,
  hasSeatmap: partnerDraft.hasSeatmap,
  version: partnerDraft.version,
  updatedAt: partnerDraft.updatedAt,
};
const ownedBy = (o: DraftOwner) => and(eq(partnerDraft.promoterId, o.promoterId), eq(partnerDraft.accountId, o.accountId));
const oneOf = (o: DraftOwner, draftId: string) => and(ownedBy(o), eq(partnerDraft.id, draftId));

const IMAGE = { id: partnerDraftImage.id, imageKey: partnerDraftImage.imageKey, kind: partnerDraftImage.kind, width: partnerDraftImage.width, height: partnerDraftImage.height };
const imagesOf = (o: DraftOwner, draftId: string) => and(eq(partnerDraftImage.promoterId, o.promoterId), eq(partnerDraftImage.accountId, o.accountId), eq(partnerDraftImage.draftId, draftId));
const liveImagesOf = (o: DraftOwner, draftId: string) => and(imagesOf(o, draftId), isNotNull(partnerDraftImage.storedAt), isNull(partnerDraftImage.discardedAt));

@Injectable()
export class DrizzlePartnerDraftStore implements PartnerDraftStore {
  constructor(@Inject(PARTNER_DATABASE) private readonly db: Database) {}

  list(owner: DraftOwner): Promise<PartnerDraftHead[]> {
    return this.#in(owner, (tx) => tx.select(HEAD).from(partnerDraft).where(ownedBy(owner)).orderBy(desc(partnerDraft.updatedAt), desc(partnerDraft.id)));
  }

  read(owner: DraftOwner, draftId: string) {
    return this.#in(owner, async (tx) => {
      const [row] = await tx.select({ ...HEAD, content: partnerDraft.content }).from(partnerDraft).where(oneOf(owner, draftId));
      if (!row) return undefined;
      const { content, ...head } = row;
      return { head, content, images: await this.#live(tx, owner, draftId) };
    });
  }

  write(owner: DraftOwner, draftId: string, base: number, value: PartnerDraftValue, now: Date): Promise<DraftWrite> {
    return this.#in(owner, async (tx) => {
      const { imageKeys, ...columns } = value;
      if (base === 0) return this.#create(tx, owner, draftId, columns, now);
      const [head] = await tx
        .update(partnerDraft)
        .set({ ...columns, version: base + 1, updatedAt: now })
        .where(and(oneOf(owner, draftId), eq(partnerDraft.version, base)))
        .returning(HEAD);
      if (head) {
        await tx
          .update(partnerDraftImage)
          .set({ discardedAt: now })
          .where(and(liveImagesOf(owner, draftId), ...(imageKeys.length > 0 ? [notInArray(partnerDraftImage.imageKey, imageKeys)] : [])));
        return { kind: 'saved', head, images: await this.#live(tx, owner, draftId) };
      }
      return (await this.#exists(tx, owner, draftId)) ? { kind: 'stale' } : { kind: 'not-found' };
    });
  }

  remove(owner: DraftOwner, draftId: string): Promise<boolean> {
    return this.#in(owner, async (tx) => (await tx.delete(partnerDraft).where(oneOf(owner, draftId)).returning({ id: partnerDraft.id })).length > 0);
  }

  reserveImage(owner: DraftOwner, draftId: string, image: PartnerDraftImage, now: Date): Promise<'ok' | 'not-found' | 'limit'> {
    return this.#in(owner, async (tx) => {
      if (!(await this.#lock(tx, owner, draftId))) return 'not-found';
      const [others] = await tx.select({ n: count() }).from(partnerDraftImage).where(and(liveImagesOf(owner, draftId), ne(partnerDraftImage.imageKey, image.imageKey)));
      if ((others?.n ?? 0) >= DRAFT_IMAGES_MAX) return 'limit';
      await tx.insert(partnerDraftImage).values({ ...image, ...owner, draftId, createdAt: now });
      return 'ok';
    });
  }

  storeImage(owner: DraftOwner, draftId: string, imageId: string, now: Date): Promise<boolean> {
    return this.#in(owner, async (tx) => {
      if (!(await this.#lock(tx, owner, draftId))) return false;
      const [mine] = await tx.select(IMAGE).from(partnerDraftImage).where(and(imagesOf(owner, draftId), eq(partnerDraftImage.id, imageId)));
      if (!mine) return false;
      await tx.update(partnerDraftImage).set({ discardedAt: now }).where(and(liveImagesOf(owner, draftId), eq(partnerDraftImage.imageKey, mine.imageKey)));
      await tx.update(partnerDraftImage).set({ storedAt: now }).where(eq(partnerDraftImage.id, imageId));
      return true;
    });
  }

  image(owner: DraftOwner, draftId: string, imageKey: string): Promise<PartnerDraftImage | undefined> {
    return this.#in(owner, async (tx) => {
      if (!(await this.#exists(tx, owner, draftId))) return undefined;
      return (await tx.select(IMAGE).from(partnerDraftImage).where(and(liveImagesOf(owner, draftId), eq(partnerDraftImage.imageKey, imageKey))))[0];
    });
  }

  discardedImages(owner: DraftOwner, draftId: string): Promise<string[]> {
    return this.#in(owner, async (tx) => {
      const isGone = !(await this.#exists(tx, owner, draftId));
      const rows = await tx
        .select({ id: partnerDraftImage.id })
        .from(partnerDraftImage)
        .where(and(imagesOf(owner, draftId), isNotNull(partnerDraftImage.storedAt), ...(isGone ? [] : [isNotNull(partnerDraftImage.discardedAt)])));
      return rows.map((r) => r.id);
    });
  }

  async forgetImage(owner: DraftOwner, imageId: string): Promise<void> {
    await this.#in(owner, (tx) => tx.delete(partnerDraftImage).where(and(eq(partnerDraftImage.promoterId, owner.promoterId), eq(partnerDraftImage.accountId, owner.accountId), eq(partnerDraftImage.id, imageId))));
  }

  /** 계정 단위로 줄을 세워 세므로 동시에 둘을 만들어도 한도를 넘지 않는다 */
  async #create(tx: DbTransaction, owner: DraftOwner, draftId: string, value: Omit<PartnerDraftValue, 'imageKeys'>, now: Date): Promise<DraftWrite> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`partner-draft:${owner.promoterId}:${owner.accountId}`}, 0))`);
    if (await this.#exists(tx, owner, draftId)) return { kind: 'stale' };
    const [mine] = await tx.select({ n: count() }).from(partnerDraft).where(ownedBy(owner));
    if ((mine?.n ?? 0) >= DRAFTS_PER_ACCOUNT) return { kind: 'limit' };
    const [head] = await tx
      .insert(partnerDraft)
      .values({ id: draftId, ...owner, ...value, version: 1, createdAt: now, updatedAt: now })
      .returning(HEAD);
    return { kind: 'saved', head: head!, images: [] };
  }

  #live(tx: DbTransaction, owner: DraftOwner, draftId: string): Promise<PartnerDraftImage[]> {
    return tx.select(IMAGE).from(partnerDraftImage).where(liveImagesOf(owner, draftId)).orderBy(asc(partnerDraftImage.id));
  }

  /** 이미지를 담는 일과 초안을 고치고 지우는 일이 겹치지 않게 초안 행을 잠근다. 초안이 없으면 false */
  async #lock(tx: DbTransaction, owner: DraftOwner, draftId: string): Promise<boolean> {
    return (await tx.select({ id: partnerDraft.id }).from(partnerDraft).where(oneOf(owner, draftId)).for('no key update')).length > 0;
  }

  async #exists(tx: DbTransaction, owner: DraftOwner, draftId: string): Promise<boolean> {
    return (await tx.select({ id: partnerDraft.id }).from(partnerDraft).where(oneOf(owner, draftId))).length > 0;
  }

  #in<T>(owner: DraftOwner, work: (tx: DbTransaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work, { tenantId: owner.promoterId });
  }
}

/** 정비 역할(core_maintenance)로 접속해 모든 판매자의 남은 이미지를 찾는다 */
export class DrizzlePartnerDraftImageLeftovers implements PartnerDraftImageLeftovers {
  constructor(private readonly db: Database) {}

  async leftovers(pendingBefore: Date, after: string | undefined, limit: number): Promise<string[]> {
    const r = await this.db.db.execute<{ id: string }>(sql`
      select i.id from partner_draft_image i
      where ${after === undefined ? sql`true` : sql`i.id > ${after}::uuid`}
        and (i.discarded_at is not null
          or (i.stored_at is null and i.created_at < ${pendingBefore.toISOString()}::timestamptz)
          or (i.stored_at is not null and not exists (
            select 1 from partner_draft d where d.promoter_id = i.promoter_id and d.account_id = i.account_id and d.id = i.draft_id)))
      order by i.id limit ${limit}`);
    return r.rows.map((x) => x.id);
  }

  async forget(imageId: string): Promise<void> {
    await this.db.db.execute(sql`delete from partner_draft_image where id = ${imageId}::uuid`);
  }
}
