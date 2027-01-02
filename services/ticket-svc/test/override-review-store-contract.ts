// 예외 통과 사후 검토의 저장소 계약(O-T34 ③~⑥, docs/features/offline-gate.md §7.2·§9.1).
// 같은 묶음을 메모리 저장소(단위, override-review.test.ts)와 실제 PostgreSQL 저장소(통합, gate-flag-review.int.test.ts)에 돌린다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { ScannerGateStore } from '../src/modules/scanner/domain/ports.js';
import type { ScanEventInput } from '../src/modules/scanner/domain/scanner-gate.js';

const NOW = Date.parse('2026-12-23T11:30:00.000Z');
const HOUR = 3_600_000;

export interface OverrideReviewWorld {
  store: ScannerGateStore;
  ticket(eventId: string): Promise<string>;
  /** 입장 기록을 마감한다 */
  close(eventId: string, closedAtMs: number): Promise<void>;
}

export function overrideReviewStoreContract(name: string, world: () => OverrideReviewWorld): void {
  describe(`O-T34 예외 통과 사후 검토 저장소(${name})`, () => {
    let deviceSeq = 0;
    /** 책임자 한 명이 예외로 들여보낸 기록 하나의 사후 검토 표시 */
    async function pass(eventId: string, lead: string, atMs: number, over: Partial<ScanEventInput> = {}): Promise<string> {
      const session = randomUUID();
      const scan: ScanEventInput = { id: randomUUID(), eventId, ticketId: await world().ticket(eventId), scannerSessionId: session, direction: 'IN', method: 'OVERRIDE', result: 'PASS', reason: 'OVERRIDE_PHONE_DEAD', gateZone: '동문', scannedAtDevice: new Date(atMs).toISOString(), knownSeq: 0, deviceSeq: ++deviceSeq, ...over };
      const r = await world().store.acceptScans({ eventId, deviceId: randomUUID(), sessionId: session, staffAccountId: lead, sessions: { [session]: { accountId: lead } }, scans: [scan], nowMs: atMs });
      return r.flags.find((f) => f.kind === 'OVERRIDE_REVIEW')!.flagId;
    }
    /** 다른 시험의 회차를 뺀 보낼 건 */
    const pendingOf = async (flagIds: readonly string[]) => (await world().store.pendingFlagCases(1_000)).filter((c) => flagIds.includes(c.flagId));

    test(`O-T34 ③ 입장 기록을 마감하기 전에는 보내지 않고, 마감 뒤에는 마감 시각부터 기한을 센다. 마감 뒤에 올라온 기록은 올라온 때부터다(${name})`, async () => {
      const eventId = randomUUID();
      const early = await pass(eventId, randomUUID(), NOW);
      expect(await pendingOf([early])).toEqual([]);
      await world().close(eventId, NOW + HOUR);
      const late = await pass(eventId, randomUUID(), NOW + 3 * HOUR);
      expect(await pendingOf([early, late])).toEqual([
        { flagId: early, eventId, category: 'OVERRIDE_REVIEW', dueBaseAtMs: NOW + HOUR },
        { flagId: late, eventId, category: 'OVERRIDE_REVIEW', dueBaseAtMs: NOW + 3 * HOUR },
      ]);
      await world().store.markFlagCaseOpened(early, NOW + 4 * HOUR);
      expect((await pendingOf([early, late])).map((c) => c.flagId)).toEqual([late]);
    });

    test(`O-T34 ④ 결과를 적으면 미처리에서 빠지고 다시 보낼 건이 되지 않는다(${name})`, async () => {
      const eventId = randomUUID();
      const [ok, bad] = [await pass(eventId, randomUUID(), NOW), await pass(eventId, randomUUID(), NOW)];
      await world().close(eventId, NOW + HOUR);
      for (const flagId of [ok, bad]) await world().store.markFlagCaseOpened(flagId, NOW + HOUR);
      expect((await world().store.gateSummary(eventId)).openFlags).toBe(2);
      const reviewedBy = randomUUID();
      expect(await world().store.recordOverrideReview({ flagId: ok, result: 'OK', reviewedBy, nowMs: NOW + 2 * HOUR })).toBe('RECORDED');
      expect(await world().store.recordOverrideReview({ flagId: bad, result: 'SUSPECT', reviewedBy, nowMs: NOW + 2 * HOUR })).toBe('RECORDED');
      expect((await world().store.gateSummary(eventId)).openFlags).toBe(0);
      expect(await world().store.flagReview(ok)).toMatchObject({ status: 'OK', resolvedAtMs: NOW + 2 * HOUR });
      expect(await world().store.flagReview(bad)).toMatchObject({ status: 'SUSPECT' });
      expect(await pendingOf([ok, bad])).toEqual([]);
    });

    test(`O-T34 ⑤ 같은 결과는 다시 받아도 그대로고, 다른 결과·다른 종류·없는 표시는 바꾸지 않는다(${name})`, async () => {
      const eventId = randomUUID();
      const flagId = await pass(eventId, randomUUID(), NOW);
      const record = (result: 'OK' | 'SUSPECT', id = flagId, nowMs = NOW + HOUR) => world().store.recordOverrideReview({ flagId: id, result, reviewedBy: randomUUID(), nowMs });
      expect(await record('OK')).toBe('RECORDED');
      expect(await record('OK', flagId, NOW + 2 * HOUR)).toBe('RECORDED');
      expect(await record('SUSPECT')).toBe('CONFLICT');
      expect(await world().store.flagReview(flagId)).toMatchObject({ status: 'OK', resolvedAtMs: NOW + HOUR });
      expect(await record('OK', randomUUID())).toBe('NOT_FOUND');

      const session = randomUUID();
      const ticketId = await world().ticket(eventId);
      const qr = (atMs: number): ScanEventInput => ({ id: randomUUID(), eventId, ticketId, scannerSessionId: session, direction: 'IN', method: 'QR', result: 'PASS', gateZone: '동문', scannedAtDevice: new Date(atMs).toISOString(), knownSeq: 0, deviceSeq: ++deviceSeq });
      const twice = await world().store.acceptScans({ eventId, deviceId: randomUUID(), sessionId: session, scans: [qr(NOW), qr(NOW + 1_000)], nowMs: NOW + 2_000 });
      const duplicate = twice.flags.find((f) => f.kind === 'DUPLICATE')!.flagId;
      expect(await record('OK', duplicate)).toBe('CONFLICT');
      expect(await world().store.flagReview(duplicate)).toMatchObject({ status: 'OPEN', override: null });
    });

    test(`O-T34 ⑥ 대조 자료는 사유·메모와 회차 안 책임자의 차례·건수를 주고 계정은 싣지 않는다(${name})`, async () => {
      const eventId = randomUUID();
      const [first, second] = [randomUUID(), randomUUID()];
      await pass(eventId, first, NOW);
      await pass(eventId, second, NOW + 1_000);
      await pass(eventId, second, NOW + 2_000, { reason: 'OVERRIDE_CAMERA' });
      const flagId = await pass(eventId, second, NOW + 3_000, { overrideNote: '액정 파손' });
      // 다른 회차의 예외 통과는 세지 않는다
      await pass(randomUUID(), second, NOW);
      const review = await world().store.flagReview(flagId);
      expect(review?.override).toEqual({ reason: 'OVERRIDE_PHONE_DEAD', note: '액정 파손', leadNumber: 2, leadPasses: 3, leadSameReasonPasses: 2 });
      expect(review?.scans).toEqual([expect.objectContaining({ method: 'OVERRIDE', inFlag: true })]);
      expect(JSON.stringify(review)).not.toContain(second);
    });
  });
}
