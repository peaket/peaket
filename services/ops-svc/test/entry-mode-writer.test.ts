// 명령 6 진입 Degraded의 실제 쓰기 어댑터(ADR-0659, ADR-0456 결정 2·5, docs/features/control-tower.md §5 C-T44 ⑥). 실제 AWS에는 닿지 않는다.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { EdgeCommandExecutor, entryModeFromEnv, LambdaEntryMode, type Command } from '../src/modules/commands/index.js';

const ARN = 'arn:aws:lambda:ap-northeast-2:123456789012:function:peaket-edge-flag-writer-mode:live';
const NOW = Date.parse('2026-12-30T00:00:00.000Z');
const ACTOR = { accountId: '0193a000-0000-7000-8000-0000000000f1', sessionId: '', role: 'commander' };
const command = { commandId: 'c-1', type: 'DEGRADED_MODE', params: { mode: 'ENTRY_DEGRADED', expiresAt: new Date(NOW + 60_000).toISOString() } } as unknown as Command;

let server: Server;
let writer: LambdaEntryMode;
let calls: { url: string; body: unknown }[];
let reply: { status?: number; body: string; headers?: Record<string, string> } | 'hang';

beforeEach(async () => {
  calls = [];
  reply = { body: '{"schema":1,"result":"WRITTEN"}' };
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      calls.push({ url: decodeURIComponent(req.url ?? ''), body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      if (reply !== 'hang') res.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...reply.headers }).end(reply.body);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  writer = entryModeFromEnv({ PEAKET_ENV: 'ci', PEAKET_ENTRY_MODE_WRITER_FUNCTION: ARN, PEAKET_LAMBDA_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })!;
});
afterEach(async () => {
  writer.close();
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
});

describe('진입 모드 쓰기 어댑터(C-T44 ⑥)', () => {
  test('C-T44 ⑥-a 켜기와 되돌리기가 mode 함수에 mode:entry 값을 보내고 써졌을 때만 ACKED다', async () => {
    const edge = new EdgeCommandExecutor({ entryMode: writer, nowMs: () => NOW });
    expect(await edge.execute(command, ACTOR)).toMatchObject({ status: 'ACKED' });
    expect(await edge.revert(command, ACTOR)).toMatchObject({ status: 'ACKED' });
    expect(calls.map((c) => c.url)).toEqual([`/2015-03-31/functions/${ARN}/invocations`, `/2015-03-31/functions/${ARN}/invocations`]);
    expect(calls.map((c) => c.body)).toEqual([
      { schema: 1, key: 'mode:entry', value: JSON.stringify({ on: true, expireAtMs: NOW + 60_000 }) },
      { schema: 1, key: 'mode:entry', value: JSON.stringify({ on: false, expireAtMs: NOW }) },
    ]);
  });

  test.each([
    ['입력 거절', { body: '{"schema":1,"result":"REJECTED","reason":"expiry"}' }],
    ['저장소 실패', { body: '{"schema":1,"result":"UNAVAILABLE","reason":"denied"}' }],
    ['함수 오류', { body: '{"errorMessage":"secret"}', headers: { 'x-amz-function-error': 'Unhandled' } }],
    ['깨진 답', { body: 'nope' }],
    ['HTTP 403', { status: 403, body: '{"Message":"secret"}' }],
    ['무응답', 'hang' as const],
  ])('C-T44 ⑥-b [ASVS v5.0.0-13.3.2] %s이면 켜기·되돌리기 모두 까닭 이름만 남기고 실패한다', async (_name, answer) => {
    reply = answer;
    const edge = new EdgeCommandExecutor({ entryMode: writer, nowMs: () => NOW });
    const failed = { status: 'FAILED', error: 'edge-mode-unavailable' };
    expect(await Promise.all([edge.execute(command, ACTOR), edge.revert(command, ACTOR)])).toEqual([failed, failed]);
  });

  test('C-T44 ⑥-c 진입 모드만 이은 환경에서 WAF·CloudFront 명령은 target-not-wired다', async () => {
    const edge = new EdgeCommandExecutor({ entryMode: writer });
    const failed = { status: 'FAILED', error: 'target-not-wired' };
    const block = { ...command, type: 'BLOCK_ASN_IP', params: {} } as unknown as Command;
    const mirror = { ...command, params: { mode: 'STATE_MIRROR_FIXED' } } as unknown as Command;
    for (const c of [block, mirror]) {
      expect(await edge.execute(c, ACTOR)).toEqual(failed);
      expect(await edge.revert(c, ACTOR)).toEqual(failed);
    }
  });

  test('C-T44 ⑥-d 함수 환경 값이 없으면 잇지 않고, 별칭 없는 ARN과 운영의 흉내 주소는 시작을 막는다', () => {
    expect(entryModeFromEnv({ PEAKET_ENV: 'prod' })).toBeUndefined();
    expect(() => entryModeFromEnv({ PEAKET_ENV: 'prod', PEAKET_ENTRY_MODE_WRITER_FUNCTION: ARN.replace(':live', '') })).toThrow(/PEAKET_ENTRY_MODE_WRITER_FUNCTION/);
    expect(() => entryModeFromEnv({ PEAKET_ENV: 'prod', PEAKET_ENTRY_MODE_WRITER_FUNCTION: ARN, PEAKET_LAMBDA_ENDPOINT: 'http://127.0.0.1:1' })).toThrow(/PEAKET_LAMBDA_ENDPOINT/);
  });
});
