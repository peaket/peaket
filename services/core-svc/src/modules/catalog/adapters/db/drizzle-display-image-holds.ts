// 팬에게 보인 뒤 지운 그림의 보관 표(ADR-0581 결정 5, 0132, docs/data.md display_image_hold). 줄은 DB 트리거가 적는다.
// held는 서비스 역할(core_app), 나머지는 정비 역할(core_maintenance)로 부른다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { DisplayImageHolds, DisplayImageHoldStore, DisplayImageHoldWork } from '../../domain/display-image-hold.js';

export class DrizzleDisplayImageHolds implements DisplayImageHolds, DisplayImageHoldStore {
  constructor(private readonly db: Database) {}

  async held(imageId: string): Promise<boolean> {
    return (await this.db.db.execute(sql`select 1 as one from display_image_hold where image_id = ${imageId}::uuid`)).rows.length > 0;
  }

  async belongsToProduction(imageId: string): Promise<boolean> {
    return (await this.db.db.execute(sql`select 1 as one from production_image where id = ${imageId}::uuid`)).rows.length > 0;
  }

  async due(after: string | undefined, limit: number): Promise<DisplayImageHoldWork[]> {
    const r = await this.db.db.execute<{ image_id: string; expired: boolean }>(sql`
      select * from (
        select image_id, hidden_at, not display_image_in_revision(image_id, production_id, promoter_id) as expired from display_image_hold
        where ${after ?? null}::uuid is null or image_id > ${after ?? null}::uuid
      ) h where expired or hidden_at is null order by image_id limit ${limit}`);
    return r.rows.map((x) => ({ imageId: x.image_id, expired: x.expired }));
  }

  async markHidden(imageId: string, at: Date): Promise<void> {
    await this.db.db.execute(sql`update display_image_hold set hidden_at = ${at}::timestamptz where image_id = ${imageId}::uuid and hidden_at is null`);
  }

  async remove(imageId: string): Promise<void> {
    await this.db.db.execute(sql`delete from display_image_hold where image_id = ${imageId}::uuid`);
  }
}
