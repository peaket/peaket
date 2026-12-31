// 고정한 차트와 도우미 설정의 저장소(ops 0165, docs/data.md analysis_pin·analysis_setting).
import type { Database } from '@peaket/platform';
import { and, desc, eq } from 'drizzle-orm';
import { appendAuditIn } from '../../../audit/index.js';
import type { Evaluation, SqlMode } from '../../domain/pilot.js';
import type { AssistantAudit, AssistantSettings, PinStore, SettingsStore } from '../../domain/ports.js';
import { PINS_MAX, type Calculation, type Pin } from '../../domain/question.js';
import type { Block } from '../../domain/templates.js';
import { analysisPin as pin, analysisSetting as setting } from './schema.js';

const SETTING_ID = 1;

const pinOf = (r: typeof pin.$inferSelect): Pin => ({ pinId: r.id, ownerId: r.ownerId, title: r.title, calculation: r.calculation as Calculation, block: r.block as Block, needsCheck: r.needsCheck, createdAtMs: r.createdAt.getTime() });

export class DrizzlePinStore implements PinStore {
  constructor(private readonly database: Database) {}

  async create(p: Pin): Promise<void> {
    await this.database.db.insert(pin).values({ id: p.pinId, ownerId: p.ownerId, title: p.title, calculation: p.calculation, block: p.block, needsCheck: p.needsCheck, createdAt: new Date(p.createdAtMs) });
  }

  async list(ownerId: string): Promise<readonly Pin[]> {
    return (await this.database.db.select().from(pin).where(eq(pin.ownerId, ownerId)).orderBy(desc(pin.createdAt), desc(pin.id)).limit(PINS_MAX)).map(pinOf);
  }

  async get(pinId: string): Promise<Pin | undefined> {
    const [row] = await this.database.db.select().from(pin).where(eq(pin.id, pinId)).limit(1);
    return row && pinOf(row);
  }

  async delete(pinId: string, ownerId: string): Promise<boolean> {
    return (await this.database.db.delete(pin).where(and(eq(pin.id, pinId), eq(pin.ownerId, ownerId))).returning({ id: pin.id })).length > 0;
  }
}

export class DrizzleSettingsStore implements SettingsStore {
  constructor(private readonly database: Database) {}

  async get(): Promise<AssistantSettings> {
    const [r] = await this.database.db.select().from(setting).where(eq(setting.id, SETTING_ID)).limit(1);
    if (!r) throw new Error('analysis_setting에 줄이 없다(ops 0165)');
    return { version: r.version, enabled: r.enabled, sqlMode: r.sqlMode as SqlMode, stoppedReason: r.stoppedReason, pilotMembers: r.pilotMembers, reviewers: r.reviewers, evaluation: r.evaluation as Evaluation | null, changedAtMs: r.changedAt?.getTime() ?? null };
  }

  save(next: AssistantSettings, audit: AssistantAudit): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const rows = await tx
        .update(setting)
        .set({
          version: next.version + 1,
          enabled: next.enabled,
          sqlMode: next.sqlMode,
          stoppedReason: next.stoppedReason,
          pilotMembers: [...next.pilotMembers],
          reviewers: [...next.reviewers],
          evaluation: next.evaluation,
          changedAt: next.changedAtMs === null ? null : new Date(next.changedAtMs),
        })
        .where(and(eq(setting.id, SETTING_ID), eq(setting.version, next.version)))
        .returning({ version: setting.version });
      if (rows.length === 0) return false;
      await appendAuditIn(tx, audit);
      return true;
    });
  }
}
