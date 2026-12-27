// F-04-14 구현 리뷰 수정 시험(IR-07·IR-14). 제품 정비 루프와 S3 격리 버킷 조립을 직접 본다.
import 'reflect-metadata';
import { describe, expect, test } from 'vitest';
import * as inv from '../src/modules/investigations/index.js';

const ev = inv as unknown as Record<string, any>;

describe('F-04-14 구현 리뷰 정비·조립', () => {
  test('IR-07 정비 한 단계가 실패해도 tick은 멈추지 않고 다음 단계를 부른다', async () => {
    const calls: string[] = [];
    const evidence = {
      async buildDue() {
        calls.push('build');
        throw new Error('S3 일시 오류');
      },
      async verifyDue() {
        calls.push('verify');
      },
      async disposeDue() {
        calls.push('dispose');
      },
    };
    const posts = {
      async scanDue() {
        calls.push('scan');
      },
      async disposeDue() {
        calls.push('post-dispose');
      },
    };
    const sweep = ev.startEvidenceSweep({ evidence, posts, intervalMs: 60_000 });
    await expect(sweep.tick()).resolves.toBeUndefined();
    sweep.stop();
    expect(calls).toEqual(['build', 'verify', 'dispose', 'scan', 'post-dispose']);
  });

  test('IR-22 FX-T13 증거 묶음 검증은 바퀴마다가 아니라 하루 한 번이고, 실패한 바퀴 뒤에는 다음 바퀴에 다시 한다', async () => {
    const DAY = 86_400_000;
    let now = Date.parse('2026-12-24T00:00:00.000Z');
    let fail = true;
    const verifiedAt: number[] = [];
    const idle = async () => 0;
    const sweep = ev.startEvidenceSweep({
      evidence: {
        buildDue: idle,
        disposeDue: idle,
        verifyDue: async (at: number) => {
          verifiedAt.push(at);
          if (fail) throw new Error('저장소 일시 오류');
        },
      },
      posts: { scanDue: idle, disposeDue: idle },
      intervalMs: DAY,
      now: () => now,
    });
    const start = now;
    await sweep.tick();
    fail = false;
    now += 60_000;
    await sweep.tick();
    for (const step of [60_000, DAY - 60_000 - 1, 1]) {
      now += step;
      await sweep.tick();
    }
    sweep.stop();
    expect(verifiedAt.map((t) => t - start)).toEqual([0, 60_000, 60_000 + DAY]);
  });

  test('FX-T19 ㉔ 게시물 파기는 바퀴마다가 아니라 한 시간에 한 번이다', async () => {
    const HOUR = 3_600_000;
    let now = Date.parse('2026-12-24T00:00:00.000Z');
    const start = now;
    const disposedAt: number[] = [];
    const idle = async () => 0;
    const sweep = ev.startEvidenceSweep({
      evidence: { buildDue: idle, disposeDue: idle, verifyDue: idle },
      posts: { scanDue: idle, disposeDue: async (at: number) => void disposedAt.push(at - start) },
      intervalMs: HOUR,
      now: () => now,
    });
    for (const step of [0, 60_000, HOUR - 60_000 - 1, 1]) {
      now += step;
      await sweep.tick();
    }
    sweep.stop();
    expect(disposedAt).toEqual([0, HOUR]);
  });

  test('IR-24 회차 정보·신고 건 원천이 붙지 않았으면 없는 회차(404)나 틀린 신고(422)가 아니라 503이다', async () => {
    for (const call of [() => new ev.UnavailableFraudEventInfo().get(), () => new ev.UnavailableFraudInquiries().publicPost()]) {
      await expect(call()).rejects.toMatchObject({ status: 503 });
    }
  });

  test('IR-14 증거 격리 버킷 이름이 없으면 S3 캡처 저장소를 만들지 않는다', () => {
    expect(() => new ev.S3ExternalPostCaptures({ evidenceBucket: 'evidence', kmsKeyId: 'key' })).toThrow(/격리 버킷/);
  });
});
