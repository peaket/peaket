// F-02-6(동결 로컬) 엣지·WAF·CDN 포트 계약 시험. 구현 전 트리에서는 새 모듈이 없어 실행 전에 실패한다.
// 구현이 끝나면 이 파일이 포트·가짜의 계약(명령 4 WAF 전송·손으로 풀기·ASN 만료, 명령 6 진입 Degraded,
// S3 사본 고정·매진 정적 응답의 실행기/되돌리기 경로)을 고정한다.
// 정본: docs/features/control-tower.md §3 명령 4·6, §5 'AWS WAF API'·'CDN 설정 API', §14 C-T44 ⑥,
// docs/features/queue-admission.md §4·§9, ADR-0078 결정 2, ADR-0223 결정 1·8·9, ADR-0234 결정 5, ADR-0349 결정 9·10.
// 실제 AWS 호출은 미실행·[가정]이다. 이 파일은 처리량·인원·K1/K2/K7 수치를 새로 주장하지 않는다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { EdgeCommandExecutor } from '../src/modules/commands/application/edge-command-executor.js';
import { MemoryCdnEdgeSettings } from '../src/modules/commands/adapters/memory-cdn-edge-settings.js';
import { MemoryEntryMode } from '../src/modules/commands/adapters/memory-entry-mode.js';
import { MemoryWafBlocks } from '../src/modules/commands/adapters/memory-waf-blocks.js';
import {
  approvalModeOf,
  ComputeDryRun,
  ExecuteCommand,
  MaintainCommands,
  MemoryAuditChain,
  MemoryCommandStore,
  reauthRequiredFor,
  requesterRolesOf,
  RevertCommand,
  WafAsnWriteOnly,
  type Command,
  type CommandType,
} from '../src/modules/commands/index.js';

const NOW = Date.parse('2026-11-28T00:00:00.000Z');
const HOUR = 60 * 60_000;
const REQUESTER = '0193a000-0000-7000-8000-0000000000f1';
const ACTOR = { accountId: REQUESTER, sessionId: '', role: 'commander' };
const NEXT = { execute: async () => ({ status: 'FAILED' as const, error: 'next-not-called' }) };
const expiry = (ms: number) => new Date(ms).toISOString();

/** 한 저장소·가짜 WAF·가짜 엣지 저장소·가짜 CloudFront를 함께 쓰는 시험 틀 */
function harness() {
  const audit = new MemoryAuditChain();
  const store = new MemoryCommandStore(audit);
  const waf = new MemoryWafBlocks();
  const entryMode = new MemoryEntryMode();
  const cdn = new MemoryCdnEdgeSettings();
  const edge = new EdgeCommandExecutor({ waf, entryMode, cdn, next: NEXT, nowMs: () => NOW });
  const execution = new ExecuteCommand(store, edge);
  const create = (type: CommandType, params: Record<string, unknown>): Promise<Command> =>
    store.create({
      commandId: randomUUID(),
      type,
      reason: '동결 로컬 F-02-6 포트 계약 시험',
      params,
      requestedBy: REQUESTER,
      requestedRole: 'commander',
      nowMs: NOW,
      approvalMode: 'ONE',
    });
  const acked = async (command: Command, nowMs = NOW): Promise<Command> => {
    const out = await execution.run(command, ACTOR, nowMs);
    expect(out.state).toBe('ACKED');
    return out;
  };
  return { audit, store, waf, entryMode, cdn, edge, execution, create, acked };
}

describe('F026-WAF 명령 4 WAF 포트', () => {
  test('F026-WAF ① 명령 4 CIDR·ASN을 WAF 포트에 넣고 ACKED가 되며 expiresAt이 명령 행에 남는다', async () => {
    const h = harness();
    const command = await h.create('BLOCK_ASN_IP', {
      cidrs: ['198.51.100.0/24', '2001:db8:1::/48'],
      asns: [64512, 64513],
      expiresAt: expiry(NOW + HOUR),
    });
    const out = await h.execution.run(command, ACTOR, NOW);
    expect(out.state).toBe('ACKED');
    expect(out.expiresAtMs).toBe(NOW + HOUR);
    expect(await h.waf.remaining(command.commandId)).toEqual({
      cidrs: ['198.51.100.0/24', '2001:db8:1::/48'],
      asns: [64512, 64513],
    });
    // 같은 명령을 다시 넣어도 목록이 늘지 않는다(멱등)
    await h.waf.apply(command.commandId, { cidrs: ['198.51.100.0/24'], asns: [64512], expiresAtMs: NOW + HOUR });
    expect((await h.waf.remaining(command.commandId)).cidrs).toEqual(['198.51.100.0/24', '2001:db8:1::/48']);
    // 실행 시작·ACKED 감사 기록에도 전송 결과가 남는다(명령 4의 감사 경로)
    const auditOf = (recordType: string) => h.audit.entries.filter((e) => e.recordType === recordType).map((e) => e.record.payload);
    expect(auditOf('COMMAND_EXECUTION_STARTED')).toContainEqual(expect.objectContaining({ state: 'DISPATCHED', attempt: 1 }));
    expect(auditOf('COMMAND_ACKED')).toContainEqual(expect.objectContaining({ state: 'ACKED', result: { transport: 'waf', cidrs: 2, asns: 2 } }));
  });

  test('F026-WAF ② WAF 실패는 waf-unavailable:cidr·:asn으로 갈리고 부분 성공 뒤 재시도가 그 부분을 보존한다', async () => {
    // CIDR 쪽 실패는 아무것도 더하지 않는다
    const cidrFail = harness();
    const cidrCommand = await cidrFail.create('BLOCK_ASN_IP', { cidrs: ['198.51.100.0/24'], asns: [], expiresAt: expiry(NOW + HOUR) });
    cidrFail.waf.failApplyPart = 'cidr';
    const cidrOut = await cidrFail.execution.run(cidrCommand, ACTOR, NOW);
    expect(cidrOut.state).toBe('FAILED');
    expect(cidrOut.lastError).toBe('waf-unavailable:cidr');
    expect(await cidrFail.waf.remaining(cidrCommand.commandId)).toEqual({ cidrs: [], asns: [] });

    // ASN 쪽 실패는 CIDR을 먼저 더한 뒤 실패한다(부분 성공)
    const asnFail = harness();
    const asnCommand = await asnFail.create('BLOCK_ASN_IP', { cidrs: ['198.51.100.0/24'], asns: [64512], expiresAt: expiry(NOW + HOUR) });
    asnFail.waf.failApplyPart = 'asn';
    const asnOut = await asnFail.execution.run(asnCommand, ACTOR, NOW);
    expect(asnOut.state).toBe('FAILED');
    expect(asnOut.lastError).toBe('waf-unavailable:asn');
    expect(await asnFail.waf.remaining(asnCommand.commandId)).toEqual({ cidrs: ['198.51.100.0/24'], asns: [] });

    // 다시 하기(T11): 같은 명령·같은 목록, CIDR은 그대로 두고 ASN만 더한다
    asnFail.waf.failApplyPart = undefined;
    const current = await asnFail.store.find(asnCommand.commandId);
    expect(current).toBeDefined();
    const retried = await asnFail.execution.run(current!, ACTOR, NOW + 1);
    expect(retried.state).toBe('ACKED');
    expect(await asnFail.waf.remaining(asnCommand.commandId)).toEqual({ cidrs: ['198.51.100.0/24'], asns: [64512] });
  });

  test('F026-WAF ③ 손으로 풀기는 RevertCommand·EdgeCommandExecutor를 지나 다른 살아 있는 명령 4가 막는 대역·ASN을 남긴다', async () => {
    const h = harness();
    const a = await h.create('BLOCK_ASN_IP', { cidrs: ['198.51.100.0/24'], asns: [64512], expiresAt: expiry(NOW + HOUR) });
    const b = await h.create('BLOCK_ASN_IP', { cidrs: ['198.51.100.0/24'], asns: [64512], expiresAt: expiry(NOW + HOUR) });
    await h.acked(a);
    await h.acked(b);
    const reverted = await new RevertCommand(h.store, h.edge).execute({ commandId: a.commandId, reason: '손으로 풀기', actor: ACTOR, nowMs: NOW + 1 });
    expect(reverted.pending).toBe(false);
    expect(reverted.command.state).toBe('REVERTED');
    expect((await h.store.find(b.commandId))!.state).toBe('ACKED');
    expect(await h.waf.remaining(a.commandId)).toEqual({ cidrs: [], asns: [] });
    expect(await h.waf.remaining(b.commandId)).toEqual({ cidrs: ['198.51.100.0/24'], asns: [64512] });
  });

  test('F026-WAF ⑧ 정비 바퀴는 만료 명령의 ASN을 WAF에서 빼고, 공유돼도 superseded로 AUTO_EXPIRED다', async () => {
    const h = harness();
    // A는 만료, B는 아직 살아 있고 같은 ASN을 막는다
    const a = await h.create('BLOCK_ASN_IP', { cidrs: [], asns: [64512], expiresAt: expiry(NOW - 1) });
    const b = await h.create('BLOCK_ASN_IP', { cidrs: [], asns: [64512], expiresAt: expiry(NOW + HOUR) });
    await h.acked(a, NOW - 2);
    await h.acked(b, NOW - 2);

    const maintain = new MaintainCommands(h.store, new ComputeDryRun(), {}, { waf: h.waf, blockIpSets: { read: async () => [] } });
    expect(await maintain.expireBlocks(NOW)).toBe(1);

    // A는 공유 ASN이라 WAF 목록에는 남지만, 그 소유는 B다. A는 superseded로 만료된다
    expect((await h.store.find(a.commandId))!.state).toBe('AUTO_EXPIRED');
    expect((await h.store.find(b.commandId))!.state).toBe('ACKED');
    expect(await h.waf.remaining(a.commandId)).toEqual({ cidrs: [], asns: [] });
    expect(await h.waf.remaining(b.commandId)).toEqual({ cidrs: [], asns: [64512] });

    // C는 겹치는 명령이 없어 WAF에서 빠지고 waf-removed로 만료된다
    const c = await h.create('BLOCK_ASN_IP', { cidrs: [], asns: [64513], expiresAt: expiry(NOW - 1) });
    await h.acked(c, NOW - 1);
    expect(await maintain.expireBlocks(NOW)).toBe(1);
    expect((await h.store.find(c.commandId))!.state).toBe('AUTO_EXPIRED');
    expect(await h.waf.remaining(c.commandId)).toEqual({ cidrs: [], asns: [] });
  });

  test('F026-WAF ⑨ 명령 4는 operator 이상 요청·2인 승인·재인증이고, dry-run은 WAF 포트를 건드리지 않는다', async () => {
    const params = { cidrs: ['198.51.100.0/24'], asns: [64512], expiresAt: expiry(NOW + HOUR) };
    expect([...requesterRolesOf('BLOCK_ASN_IP')].sort()).toEqual(['commander', 'operator']);
    expect(approvalModeOf('BLOCK_ASN_IP', params)).toBe('TWO');
    expect(reauthRequiredFor('BLOCK_ASN_IP', params)).toBe(true);

    const h = harness();
    const dryRun = new ComputeDryRun({
      sources: {
        BLOCK_ASN_IP: {
          count: async (_target, keys) => ({
            counted: keys.map((key) => ({ key, value: key === 'requests5m' ? 12 : 3, source: '시험', measuredAt: new Date(NOW).toISOString() })),
            unavailable: [],
          }),
        },
      },
    });
    const out = await dryRun.compute({ type: 'BLOCK_ASN_IP', params }, NOW);
    expect(out.approvalMode).toBe('TWO');
    expect(out.reauthRequired).toBe(true);
    expect(out.counted.map((c) => c.key).sort()).toEqual(['entryAttempts5m', 'requests5m']);
    expect(out.predicted).toEqual([]);
    expect(Object.keys(out.limits).sort()).toEqual(['blockMaxEntries', 'blockMaxTtlMs']);
    // dry-run은 저장·전송을 하지 않는다(WAF·엣지·CDN 포트 그대로, 명령 행 0)
    expect(await h.waf.remaining('not-created')).toEqual({ cidrs: [], asns: [] });
    expect(await h.entryMode.read()).toBeUndefined();
    expect(await h.cdn.read()).toMatchObject({ queueFilesOrigin: 'ORIGIN_GROUP', queueEntryResponse: 'ORIGIN' });
    expect((await h.store.list({ limit: 10 })).items).toEqual([]);
  });

  test('F026-WAF ⑩ ASN 쓰기 전용 포트는 put·remove·list만 부르고 CIDR을 다루지 않는다', async () => {
    const calls: string[] = [];
    let owned: readonly number[] = [];
    const port = new WafAsnWriteOnly({
      put: async (commandId, asns, expiresAtMs) => {
        calls.push(`put:${commandId}`);
        expect(expiresAtMs).toBe(NOW + HOUR);
        owned = [...asns];
      },
      remove: async (commandId) => {
        calls.push(`remove:${commandId}`);
        owned = [];
      },
      list: async (commandId) => {
        calls.push(`list:${commandId}`);
        return owned;
      },
    });
    await port.applyAsns('c1', { asns: [64512, 64513], expiresAtMs: NOW + HOUR });
    expect(await port.remainingAsns('c1')).toEqual([64512, 64513]);
    await port.releaseAsns('c1');
    expect(await port.remainingAsns('c1')).toEqual([]);
    expect(calls).toEqual(['put:c1', 'list:c1', 'remove:c1', 'list:c1']);
  });
});

describe('F026-ENTRY·F026-CDN 명령 6 포트', () => {
  test('F026-ENTRY ⑤ ENTRY_DEGRADED 실행은 mode:entry에 on과 expireAtMs를 쓰고 되돌리기는 on=false를 쓴다', async () => {
    const h = harness();
    const command = await h.create('DEGRADED_MODE', { mode: 'ENTRY_DEGRADED', expiresAt: expiry(NOW + HOUR) });
    const out = await h.execution.run(command, ACTOR, NOW);
    expect(out.state).toBe('ACKED');
    expect(h.entryMode.value).toEqual({ on: true, expireAtMs: NOW + HOUR });
    const reverted = await h.edge.revert(out, ACTOR);
    expect(reverted.status).toBe('ACKED');
    expect(h.entryMode.value).toEqual({ on: false, expireAtMs: NOW });
  });

  test('F026-ENTRY ⑦ 엣지 저장소·CloudFront 설정 실패는 FAILED edge-mode-unavailable·cdn-settings-unavailable이고 다시 하기가 같은 값을 다시 쓴다', async () => {
    // 엣지 저장소 실패: ACKED가 아니고 값도 쓰지 않는다
    const entry = harness();
    const entryCommand = await entry.create('DEGRADED_MODE', { mode: 'ENTRY_DEGRADED', expiresAt: expiry(NOW + HOUR) });
    entry.entryMode.failWrites = true;
    const entryFailed = await entry.execution.run(entryCommand, ACTOR, NOW);
    expect(entryFailed.state).toBe('FAILED');
    expect(entryFailed.lastError).toBe('edge-mode-unavailable');
    expect(entry.entryMode.value).toBeUndefined();
    // 다시 하기(T11): 같은 값(on·expireAtMs)을 그대로 다시 쓴다
    entry.entryMode.failWrites = false;
    const entryRetried = await entry.execution.run((await entry.store.find(entryCommand.commandId))!, ACTOR, NOW + 1);
    expect(entryRetried.state).toBe('ACKED');
    expect(entry.entryMode.value).toEqual({ on: true, expireAtMs: NOW + HOUR });

    // CloudFront 설정 실패: S3 고정이 켜졌다고 기록하지 않는다
    const cdn = harness();
    const mirror = await cdn.create('DEGRADED_MODE', { mode: 'STATE_MIRROR_FIXED' });
    cdn.cdn.failApplies = true;
    const cdnFailed = await cdn.execution.run(mirror, ACTOR, NOW);
    expect(cdnFailed.state).toBe('FAILED');
    expect(cdnFailed.lastError).toBe('cdn-settings-unavailable');
    expect((await cdn.cdn.read()).queueFilesOrigin).toBe('ORIGIN_GROUP');
    cdn.cdn.failApplies = false;
    const cdnRetried = await cdn.execution.run((await cdn.store.find(mirror.commandId))!, ACTOR, NOW + 1);
    expect(cdnRetried.state).toBe('ACKED');
    expect((await cdn.cdn.read()).queueFilesOrigin).toBe('S3_FALLBACK');
  });

  test('F026-ENTRY ⑧ 네 모드 dry-run은 2인·재인증을 알리고 엣지·CDN 포트를 쓰지 않는다', async () => {
    const h = harness();
    const dryRun = new ComputeDryRun();
    const modes: Record<string, unknown>[] = [
      { mode: 'ENTRY_DEGRADED', expiresAt: expiry(NOW + HOUR) },
      { mode: 'STATE_DEGRADED', scope: 'PLATFORM' },
      { mode: 'STATE_MIRROR_FIXED' },
      { mode: 'SOLD_OUT_STATIC' },
    ];
    for (const params of modes) {
      const out = await dryRun.compute({ type: 'DEGRADED_MODE', params }, NOW);
      expect(out.approvalMode).toBe('TWO');
      expect(out.reauthRequired).toBe(true);
      // 새 네 모드는 유형별로 세는 값이 없다(값을 0으로 지어내지 않는다)
      expect(out.counted).toEqual([]);
      expect(out.predicted).toEqual([]);
    }
    expect(await h.entryMode.read()).toBeUndefined();
    expect(await h.cdn.read()).toMatchObject({ queueFilesOrigin: 'ORIGIN_GROUP', queueEntryResponse: 'ORIGIN' });
    expect((await h.store.list({ limit: 10 })).items).toEqual([]);
  });

  test('F026-CDN ① STATE_MIRROR_FIXED는 queue-files 원본을 S3 사본으로 고정하고 되돌리기는 원본 그룹으로 돌린다', async () => {
    const h = harness();
    const command = await h.create('DEGRADED_MODE', { mode: 'STATE_MIRROR_FIXED' });
    const before = await h.cdn.read();
    expect(before.queueFilesOrigin).toBe('ORIGIN_GROUP');
    const out = await h.execution.run(command, ACTOR, NOW);
    expect(out.state).toBe('ACKED');
    expect((await h.cdn.read()).queueFilesOrigin).toBe('S3_FALLBACK');
    const reverted = await h.edge.revert(out, ACTOR);
    expect(reverted.status).toBe('ACKED');
    expect((await h.cdn.read()).queueFilesOrigin).toBe('ORIGIN_GROUP');
  });

  test('F026-CDN ② SOLD_OUT_STATIC은 queue 진입 응답을 정적 매진으로 바꾸고 되돌리기는 원본으로 돌린다', async () => {
    const h = harness();
    const command = await h.create('DEGRADED_MODE', { mode: 'SOLD_OUT_STATIC' });
    expect((await h.cdn.read()).queueEntryResponse).toBe('ORIGIN');
    const out = await h.execution.run(command, ACTOR, NOW);
    expect(out.state).toBe('ACKED');
    expect((await h.cdn.read()).queueEntryResponse).toBe('SOLD_OUT_STATIC');
    const reverted = await h.edge.revert(out, ACTOR);
    expect(reverted.status).toBe('ACKED');
    expect((await h.cdn.read()).queueEntryResponse).toBe('ORIGIN');
  });

  test('F026-CDN ③ 매진 정적 응답을 켜고 끄면 queue 배포의 진입 응답 모드가 바뀌고 S3 고정과 독립이다', async () => {
    const cdn = new MemoryCdnEdgeSettings();
    await cdn.apply({ soldOutStatic: true });
    expect((await cdn.read()).queueEntryResponse).toBe('SOLD_OUT_STATIC');
    // S3 고정을 켜고 끄어도 매진 정적 응답은 그대로다
    await cdn.apply({ stateMirrorFixed: true });
    expect((await cdn.read()).queueEntryResponse).toBe('SOLD_OUT_STATIC');
    await cdn.apply({ stateMirrorFixed: false });
    expect((await cdn.read()).queueEntryResponse).toBe('SOLD_OUT_STATIC');
    await cdn.apply({ soldOutStatic: false });
    expect((await cdn.read()).queueEntryResponse).toBe('ORIGIN');
  });

  test('F026-CDN ④ 두 명령을 모두 켠 뒤 하나만 RevertCommand로 되돌려도 다른 스위치가 남는다', async () => {
    const h = harness();
    const mirror = await h.create('DEGRADED_MODE', { mode: 'STATE_MIRROR_FIXED' });
    const soldOut = await h.create('DEGRADED_MODE', { mode: 'SOLD_OUT_STATIC' });
    await h.acked(mirror);
    await h.acked(soldOut);
    expect(await h.cdn.read()).toMatchObject({ queueFilesOrigin: 'S3_FALLBACK', queueEntryResponse: 'SOLD_OUT_STATIC' });

    // S3 고정만 되돌린다
    const offMirror = await new RevertCommand(h.store, h.edge).execute({ commandId: mirror.commandId, reason: 'S3 사본 고정 해제', actor: ACTOR, nowMs: NOW + 1 });
    expect(offMirror.command.state).toBe('REVERTED');
    expect(await h.cdn.read()).toMatchObject({ queueFilesOrigin: 'ORIGIN_GROUP', queueEntryResponse: 'SOLD_OUT_STATIC' });
    expect((await h.store.find(soldOut.commandId))!.state).toBe('ACKED');

    // 이어서 매진 정적만 되돌린다
    const offSoldOut = await new RevertCommand(h.store, h.edge).execute({ commandId: soldOut.commandId, reason: '매진 정적 해제', actor: ACTOR, nowMs: NOW + 2 });
    expect(offSoldOut.command.state).toBe('REVERTED');
    expect(await h.cdn.read()).toMatchObject({ queueFilesOrigin: 'ORIGIN_GROUP', queueEntryResponse: 'ORIGIN' });
  });
});

describe('C-T44 ⑥ CloudFront 설정·S3 사본 고정 계약', () => {
  test('C-T44 ⑥ CloudFront 가짜의 원본 그룹은 500·502·503·504·연결 2초·시도 1회이고, S3 사본 고정은 해제 명령 전까지 유지된다', async () => {
    const cdn = new MemoryCdnEdgeSettings();
    expect((await cdn.read()).originGroup).toEqual({ failoverCodes: [500, 502, 503, 504], connectionTimeoutMs: 2_000, attempts: 1 });
    await cdn.apply({ stateMirrorFixed: true });
    // 다른 읽기·다른 스위치가 고정을 풀지 않는다
    await cdn.read();
    await cdn.apply({ soldOutStatic: true });
    expect((await cdn.read()).queueFilesOrigin).toBe('S3_FALLBACK');
    expect((await cdn.read()).queueEntryResponse).toBe('SOLD_OUT_STATIC');
    // 해제 명령(되돌리기)만 원본 그룹으로 돌린다. 매진 정적 응답은 그대로다
    await cdn.apply({ stateMirrorFixed: false });
    expect((await cdn.read()).queueFilesOrigin).toBe('ORIGIN_GROUP');
    expect((await cdn.read()).queueEntryResponse).toBe('SOLD_OUT_STATIC');
  });
});

describe('F026-PORTS 공개 면', () => {
  test('F026-PORTS ① WafBlocks·EntryModeStore·CdnEdgeSettings·Memory* 포트 계약이 공개 면에 있다', async () => {
    const waf = new MemoryWafBlocks();
    const entry = new MemoryEntryMode();
    const cdn = new MemoryCdnEdgeSettings();
    expect(typeof waf.apply).toBe('function');
    expect(typeof waf.release).toBe('function');
    expect(typeof waf.remaining).toBe('function');
    expect(typeof entry.write).toBe('function');
    expect(typeof entry.read).toBe('function');
    expect(typeof cdn.read).toBe('function');
    expect(typeof cdn.apply).toBe('function');
    expect(await entry.read()).toBeUndefined();
  });

  test('F026-PORTS ② main.ts는 local·ci에서 WAF·엣지 저장소·CloudFront 가짜를 commandExtras.edge로 잇는다', () => {
    // 주석을 빼고 실제 조립 줄만 본다(실제 AWS 어댑터는 F-09-4 미실행이라 local·ci만 가짜로 잇는다)
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    expect(main).toMatch(/const edgePorts = \['local', 'ci'\]\.includes\(auditEnvName\(process\.env\)\)/);
    expect(main).toContain('new MemoryWafBlocks()');
    expect(main).toContain('new MemoryEntryMode()');
    expect(main).toContain('new MemoryCdnEdgeSettings()');
    expect(main).toContain('...(edgePorts ? { edge: edgePorts } : {})');
  });
});
