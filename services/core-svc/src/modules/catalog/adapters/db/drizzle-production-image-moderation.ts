// 공연 그림 내리기·되돌리기와 파일 자리(ADR-0582 결정 5·6, 0145, docs/data.md production_image·production_image_takedown).
// 내리기는 관제 역할(core_ops), 자리 맞추기는 관제 역할과 정비 역할(core_maintenance)로 부른다.
import type { Database, DbTransaction } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';
import { insertPartnerInbox, type PartnerInboxKind, type PartnerInboxSignals, productionImageModeratedEntry } from '../../../notify/index.js';
import type { SaleReview } from '../../domain/production.js';
import type { ImageKind } from '../../domain/production-image.js';
import type { FoundProduction, ImageLocation, ImageTakedownBasis, ImageTakedownRecord, LockedImage, ModeratedProduction, ProductionImageModerationStore, ProductionImagePlacement } from '../../domain/production-image-moderation.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface TakedownRow {
  id: string;
  image_id: string;
  basis: ImageTakedownBasis;
  reason: string;
  taken_down_at: Date | string;
  taken_down_by: string;
  restored_at: Date | string | null;
  restored_by: string | null;
  restore_reason: string | null;
}
const toTakedown = (r: TakedownRow): ImageTakedownRecord => ({
  takedownId: r.id,
  imageId: r.image_id,
  basis: r.basis,
  reason: r.reason,
  takenDownAt: new Date(r.taken_down_at),
  takenDownBy: r.taken_down_by,
  restoredAt: r.restored_at === null ? null : new Date(r.restored_at),
  restoredBy: r.restored_by,
  restoreReason: r.restore_reason,
});

export class DrizzleProductionImageModeration implements ProductionImageModerationStore<DbTransaction> {
  constructor(
    private readonly db: Database,
    private readonly signals?: PartnerInboxSignals,
  ) {}
  readonly #noticed = new WeakMap<DbTransaction, PartnerInboxKind[]>();

  async transaction<T>(work: (tx: DbTransaction) => Promise<T>): Promise<T> {
    const noticed: PartnerInboxKind[] = [];
    const out = await this.db.transaction(async (tx) => {
      noticed.length = 0;
      this.#noticed.set(tx, noticed);
      return work(tx);
    });
    for (const kind of noticed) this.signals?.created(kind);
    return out;
  }

  async search(q: { id: string } | { title: string }, limit: number): Promise<FoundProduction[]> {
    const match =
      'id' in q
        ? sql`p.id = ${q.id}::uuid or p.id = (select e.production_id from event e where e.id = ${q.id}::uuid) or p.id = (select i.production_id from production_image i where i.id = ${q.id}::uuid)`
        : sql`replace(p.title, ' ', '') ilike ${`%${q.title.replace(/\s+/g, '').replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`;
    const r = await this.db.db.execute<{ id: string; title: string; legal_name: string; sale_review: SaleReview; down: number }>(sql`
      select p.id, p.title, s.legal_name, p.sale_review,
             (select count(*)::int from production_image i where i.production_id = p.id and i.taken_down_at is not null) as down
        from production p join promoter s on s.id = p.promoter_id
       where ${match}
       order by p.created_at desc, p.id limit ${limit}`);
    return r.rows.map((x) => ({ productionId: x.id, title: x.title, promoterName: x.legal_name, saleReview: x.sale_review, takenDownCount: x.down }));
  }

  async recordView(q: { viewId: string; imageId: string; by: string; at: Date }): Promise<boolean> {
    if (!UUID.test(q.imageId)) return false;
    const r = await this.db.db.execute(sql`
      insert into production_image_view (id, image_id, production_id, viewed_by, viewed_at)
      select ${q.viewId}::uuid, i.id, i.production_id, ${q.by}::uuid, ${q.at}::timestamptz from production_image i where i.id = ${q.imageId}::uuid and i.location = 'PRIVATE'`);
    return (r.rowCount ?? 0) > 0;
  }

  async find(productionId: string): Promise<ModeratedProduction | undefined> {
    if (!UUID.test(productionId)) return undefined;
    return this.db.transaction(
      async (tx) => {
        const [p] = (await tx.execute<{ title: string }>(sql`select title from production where id = ${productionId}::uuid`)).rows;
        if (!p) return undefined;
        const images = await tx.execute<{ id: string; kind: ImageKind; alt: string; display_order: number; taken_down_at: Date | string | null; location: ImageLocation; width: number | null }>(
          sql`select id, kind, alt, display_order, taken_down_at, location, width from production_image where production_id = ${productionId}::uuid order by kind desc, display_order`,
        );
        const takedowns = await tx.execute(sql`
          select t.* from production_image_takedown t join production_image i on i.id = t.image_id
          where t.production_id = ${productionId}::uuid order by t.taken_down_at desc, t.id`);
        return {
          productionId,
          title: p.title,
          images: images.rows.map((i) => ({ imageId: i.id, kind: i.kind, alt: i.alt, order: i.display_order, takenDownAt: i.taken_down_at === null ? null : new Date(i.taken_down_at), location: i.location, width: i.width })),
          takedowns: (takedowns.rows as unknown as TakedownRow[]).map(toTakedown),
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async lock(tx: DbTransaction, imageId: string): Promise<LockedImage | undefined> {
    if (!UUID.test(imageId)) return undefined;
    const [owner] = (await tx.execute<{ production_id: string }>(sql`select production_id from production_image where id = ${imageId}::uuid`)).rows;
    if (!owner) return undefined;
    const productionId = owner.production_id;
    // 파트너의 올리기·지우기와 판매 승인이 같은 공연 행 잠금으로 줄을 선다
    const [p] = (await tx.execute<{ title: string; promoter_id: string }>(sql`select title, promoter_id from production where id = ${productionId}::uuid for no key update`)).rows;
    if (!p) return undefined;
    // 잠금을 기다리는 사이 파트너가 지웠을 수 있어 다시 읽는다
    const [i] = (await tx.execute<{ kind: ImageKind }>(sql`select kind from production_image where id = ${imageId}::uuid`)).rows;
    if (!i) return undefined;
    const [t] = (
      await tx.execute<{ id: string; basis: ImageTakedownBasis; restored_at: Date | string | null }>(sql`
        select id, basis, restored_at from production_image_takedown where image_id = ${imageId}::uuid order by (restored_at is null) desc, taken_down_at desc limit 1`)
    ).rows;
    return { imageId, productionId, kind: i.kind, promoterId: p.promoter_id, productionTitle: p.title, lastTakedown: t ? { takedownId: t.id, basis: t.basis, restoredAt: t.restored_at === null ? null : new Date(t.restored_at) } : null };
  }

  async takeDown(tx: DbTransaction, q: { takedownId: string; image: LockedImage; basis: ImageTakedownBasis; reason: string; by: string; at: Date }): Promise<void> {
    await tx.execute(sql`
      insert into production_image_takedown (id, image_id, production_id, image_kind, basis, reason, taken_down_at, taken_down_by)
      values (${q.takedownId}::uuid, ${q.image.imageId}::uuid, ${q.image.productionId}::uuid, ${q.image.kind}, ${q.basis}, ${q.reason}, ${q.at}::timestamptz, ${q.by}::uuid)`);
    await tx.execute(sql`update production_image set taken_down_at = ${q.at}::timestamptz where id = ${q.image.imageId}::uuid`);
  }

  async restore(tx: DbTransaction, q: { takedownId: string; imageId: string; reason: string; by: string; at: Date }): Promise<void> {
    await tx.execute(sql`update production_image_takedown set restored_at = ${q.at}::timestamptz, restored_by = ${q.by}::uuid, restore_reason = ${q.reason} where id = ${q.takedownId}::uuid and restored_at is null`);
    await tx.execute(sql`update production_image set taken_down_at = null where id = ${q.imageId}::uuid`);
  }

  async notifyPartner(tx: DbTransaction, q: { image: LockedImage; takedownId: string; basis: ImageTakedownBasis; reason: string; restored: boolean; at: Date }): Promise<void> {
    const entry = productionImageModeratedEntry({
      promoterId: q.image.promoterId,
      productionId: q.image.productionId,
      productionTitle: q.image.productionTitle,
      takedownId: q.takedownId,
      imageKind: q.image.kind,
      basis: q.basis,
      reason: q.reason,
      restored: q.restored,
      at: q.at,
    });
    if (await insertPartnerInbox(tx, entry)) this.#noticed.get(tx)?.push(entry.kind);
  }
}

/** i는 production_image, p는 production의 별칭이다 */
const wanted: SQL = sql`case when i.taken_down_at is not null or (p.sale_review = 'SUSPENDED' and p.suspension_reason_code = 'LEGAL_REQUEST') then 'PRIVATE' else 'PUBLIC' end`;

export class DrizzleProductionImagePlacement implements ProductionImagePlacement {
  constructor(private readonly db: Database) {}

  async misplaced(q: { productionId?: string; limit: number }): Promise<string[]> {
    const only = q.productionId === undefined ? sql`` : sql` and i.production_id = ${q.productionId}::uuid`;
    const r = await this.db.db.execute<{ id: string }>(sql`select i.id from production_image i join production p on p.id = i.production_id where i.location <> ${wanted}${only} order by i.id limit ${q.limit}`);
    return r.rows.map((x) => x.id);
  }

  async move(imageId: string, move: (to: ImageLocation) => Promise<void>): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [i] = (await tx.execute<{ location: ImageLocation }>(sql`select location from production_image where id = ${imageId}::uuid for no key update`)).rows;
      if (!i) return false;
      // 잠근 뒤의 문장으로 다시 본다. 잠금을 기다리는 사이 되돌렸거나 다시 팔기 시작했을 수 있다
      const [w] = (await tx.execute<{ want: ImageLocation }>(sql`select ${wanted} as want from production_image i join production p on p.id = i.production_id where i.id = ${imageId}::uuid`)).rows;
      if (!w || w.want === i.location) return false;
      await move(w.want);
      await tx.execute(sql`update production_image set location = ${w.want} where id = ${imageId}::uuid`);
      return true;
    });
  }
}
