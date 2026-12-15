// F-02-7 IR027-04·09: platform의 실제 재생 가드·정규화 기준 벡터·prod 키 검사를 직접 시험한다.
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  canonicalizeRunbook,
  MemoryRunbookReplayGuard,
  parseRunbookControl,
  runbookGateConfigFromProcess,
  runbookOperatorKeysFromEnv,
  withRunbookControl,
  type RunbookProtoBundle,
  type RunbookProtoSignature,
  type RunbookSecurityEvent,
} from '../src/index.js';

const NOW = Date.parse('2026-11-28T00:00:00.000Z');
const key = (id: string, role: 'commander' | 'operator') => {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { id, operatorId: id, role, publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
};
const two = JSON.stringify([key('commander-a', 'commander'), key('commander-b', 'commander'), key('operator-c', 'operator')]);

describe('F-02-7 platform 런북', () => {
  test('IR027-09 정규화 기준 벡터·재생 가드·prod 키 검사를 직접 본다', () => {
    // RFC 8785 §3.2.3의 비ASCII 키·이스케이프·-0
    expect(
      canonicalizeRunbook({
        '\u20ac': 'Euro Sign',
        '\r': 'Carriage Return',
        '\ufb33': 'Hebrew Letter Dalet With Dagesh',
        '1': 'One',
        '\ud83d\ude00': 'Emoji: Grinning Face',
        '\u0080': 'Control',
        '\u00f6': 'Latin Small Letter O With Diaeresis',
      }),
    ).toBe('{"\\r":"Carriage Return","1":"One","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis","\u20ac":"Euro Sign","\ud83d\ude00":"Emoji: Grinning Face","\ufb33":"Hebrew Letter Dalet With Dagesh"}');
    expect(canonicalizeRunbook({ n: -0 })).toBe('{"n":0}');
    expect(() => canonicalizeRunbook({ n: 2 ** 53 })).toThrow();

    const bundle = { v: 1, commandId: '0193a000-0000-7000-9000-00000000b001', kind: 'CONTROL_KIND_SALE_PAUSE', scope: 'PLATFORM', version: NOW, reason: '시험', issuedAt: NOW, expiresAt: NOW + 300_000, requests: { 'purchase-svc': { paused: true } } };
    const bytes = Buffer.from(canonicalizeRunbook(bundle));
    expect(parseRunbookControl(bytes).ok).toBe(true);
    expect(parseRunbookControl(Buffer.from(JSON.stringify(bundle, null, 2)))).toEqual({ ok: false, reason: 'not-canonical' });
    expect(parseRunbookControl(Buffer.from(canonicalizeRunbook({ ...bundle, extra: 1 })))).toEqual({ ok: false, reason: 'bundle-malformed' });

    const guard = new MemoryRunbookReplayGuard();
    expect(guard.begin('a', 'd1', NOW + 300_000, NOW)).toBe('reserved');
    expect(guard.begin('a', 'd1', NOW + 300_000, NOW)).toBe('in-flight');
    guard.commit('a');
    expect(guard.begin('a', 'd1', NOW + 300_000, NOW)).toBe('replayed');
    expect(guard.begin('a', 'd2', NOW + 300_000, NOW)).toBe('conflict');
    expect(guard.begin('b', 'd1', NOW + 300_000, NOW)).toBe('reserved');
    guard.abort('b');
    expect(guard.begin('b', 'd1', NOW + 300_000, NOW)).toBe('reserved');
    // 기억이 expiresAt+5분을 지난 a를 정리해야 같은 commandId를 다시 받는다
    expect(guard.begin('a', 'd1', NOW + 300_000, NOW + 600_000 + 1)).toBe('reserved');

    expect(() => runbookGateConfigFromProcess({ PEAKET_ENV: 'prod' }, 'purchase-svc')).toThrow();
    expect(() => runbookGateConfigFromProcess({ PEAKET_ENV: 'prod', PEAKET_RUNBOOK_COMMANDER_KEYS: JSON.stringify([key('commander-a', 'commander'), key('operator-c', 'operator')]) }, 'purchase-svc')).toThrow();
    expect(runbookGateConfigFromProcess({ PEAKET_ENV: 'prod', PEAKET_RUNBOOK_COMMANDER_KEYS: two }, 'purchase-svc').keys?.size).toBe(3);
    expect(runbookGateConfigFromProcess({ PEAKET_ENV: 'local' }, 'purchase-svc').keys).toBeUndefined();
    expect(runbookOperatorKeysFromEnv(two).get('commander-a')?.role).toBe('commander');
  });

  test('IR027-11 서명이 바이트 모양이 아니면 16·bundle-malformed로 거부하고 보안 이벤트를 남긴다', async () => {
    const bundle = {
      v: 1,
      commandId: '0193a000-0000-7000-9000-00000000b002',
      kind: 'CONTROL_KIND_SALE_PAUSE',
      scope: 'PLATFORM',
      version: NOW,
      reason: '시험',
      issuedAt: NOW,
      expiresAt: NOW + 300_000,
      requests: { 'purchase-svc': { paused: true } },
    };
    const bytes = Buffer.from(canonicalizeRunbook(bundle));
    const request = { commandId: bundle.commandId, kind: bundle.kind, scope: bundle.scope, version: bundle.version, desiredStateJson: JSON.stringify({ paused: true }) };

    // protobuf 경유를 벗어나 런타임에 잘못된 모양이 들어온 경우(문자열·숫자·Uint16Array·null)
    const withSignature = (value: unknown): RunbookProtoSignature => {
      const sig: RunbookProtoSignature = { key_id: 'commander-a' };
      Object.defineProperty(sig, 'signature', { value, enumerable: true });
      return sig;
    };

    for (const signature of ['not-bytes', 123, new Uint16Array([1, 2]), null]) {
      const events: RunbookSecurityEvent[] = [];
      let applied = 0;
      const proto: RunbookProtoBundle = { canonical_bundle: bytes, signatures: [withSignature(signature)] };
      await expect(
        withRunbookControl({
          config: {
            keys: new Map(),
            service: 'purchase-svc',
            replay: new MemoryRunbookReplayGuard(),
            security: (e) => {
              events.push(e);
            },
            nowMs: () => NOW,
          },
          bundle: proto,
          request,
          service: 'purchase-svc',
          podName: 'purchase-svc-1',
          apply: async () => {
            applied += 1;
            return 'applied';
          },
        }),
        String(signature),
      ).rejects.toMatchObject({ code: 16, message: 'bundle-malformed' });
      expect(events, String(signature)).toHaveLength(1);
      expect(events[0], String(signature)).toMatchObject({
        kind: 'runbook-bundle-rejected',
        reason: 'bundle-malformed',
        service: 'purchase-svc',
        podName: 'purchase-svc-1',
        atMs: NOW,
      });
      expect(applied, String(signature)).toBe(0);
    }
  });
});
