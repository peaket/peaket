// 파기 기록 소비자와 사본 저장소(ADR-0555, FR-044, V-T32). 실제 DB로 끝에서 끝까지 보는 시험은 test-int/erasure-reapply.int.test.ts다.
import { erasureRecords, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { DataErasedEventsHandler } from '../src/consumers/data-erased-events.js';
import { ERASURE_REFS_KEEP_MS, ErasureCopies, erasureCopiesFromEnv, S3ObjectFolder } from '../src/modules/erasure/index.js';

const NOW = Date.parse('2026-12-24T03:00:00.000Z');
const clock = fakeClock({ now: NOW });
const ID = '0194f065-0000-7000-8000-000000000001';
const record = erasureRecords(clock, { service: 'identity-svc', target: 'account', basis: 'WITHDRAWAL', refs: [ID], erasedAt: NOW })[0]!;
const message = (value: unknown) => ({ topic: 'audit.data-erased', partition: 0, offset: '7', key: 'identity-svc:account', value: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)), headers: {} }) as never;

describe('V-T32 파기 기록 소비자', () => {
  test('V-T32 ④-4 사본을 먼저 쓰고, 사본을 쓰지 못하면 ops DB에도 넣지 않는다', async () => {
    const calls: string[] = [];
    let down = true;
    const copies = {
      add: async () => {
        calls.push('copy');
        if (down) throw new Error('S3가 끊겼다');
      },
    };
    const handler = new DataErasedEventsHandler({ add: async () => void calls.push('db') }, copies, clock);
    const event = handler.decode(message(record));
    expect(handler.keyOf(event)).toBe(record.eventKey);
    await expect(handler.handle(event)).rejects.toThrow('S3가 끊겼다');
    expect(calls).toEqual(['copy']);
    down = false;
    await handler.handle(event);
    expect(calls).toEqual(['copy', 'copy', 'db']);
  });

  test('V-T32 ⑤-3 읽지 못하거나 목록에 없는 기록은 넣지 않고 던져 보류되게 하며, 받은 값을 오류 글에 싣지 않는다', async () => {
    const handler = new DataErasedEventsHandler({ add: async () => { throw new Error('넣으면 안 된다'); } }, undefined, clock);
    for (const value of ['{"refs":["kim@example.com"', { ...record, refs: ['kim@example.com'] }, { ...record, target: 'kim@example.com' }, { ...record, service: 'unknown' }, { eventKey: record.eventKey }]) {
      const event = handler.decode(message(value));
      await expect(handler.handle(event)).rejects.toThrow(RangeError);
      await handler.handle(event).catch((err: unknown) => expect(String(err)).not.toContain('example.com'));
    }
  });
});

describe('V-T32 파기 기록 사본', () => {
  test('V-T32 ⑥-2 S3 사본은 40일 동안 고치거나 지우지 못하게 잠그고, 여러 쪽이어도 모두 읽는다', async () => {
    const sent: { name: string; input: Record<string, unknown> }[] = [];
    const objects = new Map<string, string>();
    const send = async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push({ name: command.constructor.name, input: command.input });
      const { Key, Body, Prefix, ContinuationToken } = command.input as Record<string, string>;
      if (command.constructor.name === 'PutObjectCommand') return void objects.set(Key!, Body!);
      if (command.constructor.name === 'GetObjectCommand') return { Body: { transformToString: async () => objects.get(Key!) } };
      const keys = [...objects.keys()].filter((k) => k.startsWith(Prefix!));
      return ContinuationToken ? { Contents: keys.slice(1).map((Key) => ({ Key })) } : { Contents: keys.slice(0, 1).map((Key) => ({ Key })), IsTruncated: keys.length > 1, NextContinuationToken: 'next' };
    };
    const copies = new ErasureCopies(new S3ObjectFolder({ bucket: 'b', client: { send } as never }), () => NOW);
    const other = erasureRecords(clock, { service: 'identity-svc', target: 'verification', basis: 'WITHDRAWAL', refs: [ID], erasedAt: NOW })[0]!;
    await copies.add(record);
    await copies.add(other);
    expect(sent[0]!.input).toMatchObject({ Bucket: 'b', Key: `erasures/v1/2026-12-24/${record.eventKey}.json`, ObjectLockMode: 'COMPLIANCE', ObjectLockRetainUntilDate: new Date(NOW + ERASURE_REFS_KEEP_MS) });
    expect((await copies.list('identity-svc', NOW - 86_400_000)).map((r) => r.target).sort()).toEqual(['account', 'verification']);
    expect(await copies.list('core-svc', NOW)).toEqual([]);
  });

  test('V-T32 ⑥-3 운영에서 사본 버킷이 없으면 시작하지 않고, 흉내 S3 주소는 local·ci에서만 받는다', () => {
    const from = (env: Record<string, string>) => erasureCopiesFromEnv(env, () => NOW);
    expect(from({ PEAKET_ENV: 'local' })).toBeUndefined();
    expect(from({ PEAKET_ENV: 'prod', PEAKET_ERASURE_COPY_BUCKET: 'b' })).toBeInstanceOf(ErasureCopies);
    expect(() => from({ PEAKET_ENV: 'prod' })).toThrow(/PEAKET_ERASURE_COPY_BUCKET/);
    expect(() => from({})).toThrow(/PEAKET_ERASURE_COPY_BUCKET/);
    expect(() => from({ PEAKET_ENV: 'prod', PEAKET_ERASURE_COPY_BUCKET: 'b', PEAKET_ERASURE_COPY_S3_ENDPOINT: 'http://x' })).toThrow(/local·ci/);
  });
});
