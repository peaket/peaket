// F-06-3 S1a·S1b 재현 시험: payment 0041 첫 답 보존 칸·0042 판매자 목록 칸(시험 담당, 2026-12-06).
// 정본: docs/review/plans/F-06-3-s1a.md §2.4, docs/review/plans/F-06-3-s1b.md §2.1, docs/features/settlement.md §5.1, docs/data.md payout_batch.
// 실제 DB는 Docker 통합 시험이 본다. 여기서는 0041·0042 SQL·journal·snapshot이 nullable 칸만 더하는지 본다.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const SQL_PATH = 'migrations/0041_f06_3_payout_batch_postponed.sql';
const SQL_PATH_0042 = 'migrations/0042_f06_3_payout_batch_postponed_promoters.sql';
const journal = JSON.parse(read('migrations/meta/_journal.json')) as { entries: { idx: number; tag: string }[] };

type Snapshot = {
  id: string;
  prevId: string;
  tables: Record<string, { name: string; columns: Record<string, { name: string; type: string; notNull: boolean }> }>;
};

describe('F-06-3 S1a 0041 지급 묶음 첫 답 보존 migration', () => {
  test('F-06-3 S1a 0041이 payout_batch·payout_batch_audit에 nullable postponed_payout_date를 더한다', () => {
    expect(existsSync(join(ROOT, SQL_PATH)), `${SQL_PATH} 파일이 있어야 한다`).toBe(true);
    const sql = read(SQL_PATH).replace(/\r\n/g, '\n');
    const statements = sql
      .replace(/^--.*$/gm, '')
      .split('--> statement-breakpoint')
      .map((x) => x.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    expect(statements).toHaveLength(2);
    expect(statements).toEqual([
      'ALTER TABLE "payout_batch" ADD COLUMN IF NOT EXISTS "postponed_payout_date" date;',
      'ALTER TABLE "payout_batch_audit" ADD COLUMN IF NOT EXISTS "postponed_payout_date" date;',
    ]);
    // 지우기·제약 다시 걸기·backfill·NOT NULL 강제가 없다(옛 EXPIRED 행은 호출자 값으로 닫힌다)
    for (const banned of [/\bDROP\b/i, /ADD CONSTRAINT/i, /CREATE (UNIQUE )?INDEX/i, /\bUPDATE\b/i, /SET NOT NULL/i]) expect(sql).not.toMatch(banned);
  });

  test('F-06-3 S1a 0041이 journal idx 41에 있고 snapshot이 0040 뒤를 잇는다', () => {
    expect(journal.entries.find((e) => e.idx === 40)?.tag).toBe('0040_f06_3_payout_batch_payee_expiry');
    expect(journal.entries.find((e) => e.idx === 41)?.tag).toBe('0041_f06_3_payout_batch_postponed');

    const snap40 = JSON.parse(read('migrations/meta/0040_snapshot.json')) as Snapshot;
    const snap41 = JSON.parse(read('migrations/meta/0041_snapshot.json')) as Snapshot;
    expect(snap41.prevId).toBe(snap40.id);
    expect(snap41.id).not.toBe(snap40.id);
    expect(snap41.tables['public.payout_batch']!.columns['postponed_payout_date']).toMatchObject({ name: 'postponed_payout_date', type: 'date', notNull: false });
    expect(snap41.tables['public.payout_batch_audit']!.columns['postponed_payout_date']).toMatchObject({ name: 'postponed_payout_date', type: 'date', notNull: false });
  });
});

describe('F-06-3 S1b 0042 지급 묶음 판매자 목록 migration', () => {
  test('F-06-3 S1b R-T29 ④-4 0042가 payout_batch에 nullable jsonb postponed_promoter_ids 한 칸만 더한다', () => {
    expect(existsSync(join(ROOT, SQL_PATH_0042)), `${SQL_PATH_0042} 파일이 있어야 한다`).toBe(true);
    if (!existsSync(join(ROOT, SQL_PATH_0042))) return;
    const sql = read(SQL_PATH_0042).replace(/\r\n/g, '\n');
    const statements = sql
      .replace(/^--.*$/gm, '')
      .split('--> statement-breakpoint')
      .map((x) => x.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    expect(statements).toEqual(['ALTER TABLE "payout_batch" ADD COLUMN IF NOT EXISTS "postponed_promoter_ids" jsonb;']);
    // 지우기·제약 다시 걸기·backfill·NOT NULL 강제가 없다(옛 EXPIRED 행은 목록이 빈 배열로 읽힌다)
    for (const banned of [/\bDROP\b/i, /ADD CONSTRAINT/i, /CREATE (UNIQUE )?INDEX/i, /\bUPDATE\b/i, /SET NOT NULL/i]) expect(sql).not.toMatch(banned);
  });

  test('F-06-3 S1b R-T29 ④-4 0042가 journal idx 42에 있고 snapshot이 0041 뒤를 잇는다', () => {
    expect(journal.entries.find((e) => e.idx === 41)?.tag).toBe('0041_f06_3_payout_batch_postponed');
    expect(journal.entries.find((e) => e.idx === 42)?.tag).toBe('0042_f06_3_payout_batch_postponed_promoters');

    const snap41 = JSON.parse(read('migrations/meta/0041_snapshot.json')) as Snapshot;
    const snap42Path = join(ROOT, 'migrations/meta/0042_snapshot.json');
    expect(existsSync(snap42Path), 'migrations/meta/0042_snapshot.json 파일이 있어야 한다').toBe(true);
    if (!existsSync(snap42Path)) return;
    const snap42 = JSON.parse(read('migrations/meta/0042_snapshot.json')) as Snapshot;
    expect(snap42.prevId).toBe(snap41.id);
    expect(snap42.id).not.toBe(snap41.id);
    expect(snap41.tables['public.payout_batch']!.columns['postponed_promoter_ids']).toBeUndefined();
    expect(snap42.tables['public.payout_batch']!.columns['postponed_promoter_ids']).toMatchObject({ name: 'postponed_promoter_ids', type: 'jsonb', notNull: false });
  });
});
