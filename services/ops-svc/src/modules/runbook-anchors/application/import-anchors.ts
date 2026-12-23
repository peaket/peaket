// ops-svc가 복구된 뒤 비상 런북의 앵커를 감사 체인에 넣는다(ADR-0535, C-T13).
// 객체 판 하나가 체인 한 줄이고, 한 줄마다 트랜잭션 하나다. 도중에 죽으면 다시 돌려 남은 것만 넣는다.
import { randomUUID } from 'node:crypto';
import type { RunbookOperatorKey } from '@peaket/platform';
import type { OpsAlertStore } from '../../alerts/index.js';
import { anchorNameOf, intentRecordOf, resultRecordOf, RUNBOOK_ANCHOR_INTENT, RUNBOOK_ANCHOR_RESULT, type AnchorBundle, type AnchorRecord, type AnchorRejectReason, type AnchorSource, type AnchorType, type AnchorVersion } from '../domain/anchor.js';
import type { RunbookAnchorLedger, RunbookAnchorSource } from '../domain/ports.js';
import { checkStoredObject, parseIntent, parseResult, verifyIntent } from './verify-anchor.js';

export const RUNBOOK_ANCHOR_INVALID_ALERT = 'runbook-anchor-invalid';
/** 경보 한 건에 싣는 객체 수의 끝 */
const ALERT_DETAIL_MAX = 10;

export interface AnchorFailure {
  readonly objectKey: string;
  readonly versionId: string;
  readonly reason: AnchorRejectReason;
}

export interface AnchorImportRun {
  readonly appended: number;
  readonly alreadyImported: number;
  readonly failures: readonly AnchorFailure[];
  /** 읽지 못해 이번에 끝내지 못한 명령. 틀린 앵커가 아니라 다시 돌릴 일이다 */
  readonly unreadable: readonly string[];
  /** 묶음은 있는데 결과가 없는 명령. 보내다 죽었거나 결과를 쓰지 못했으므로 적용됐는지 사람이 확인한다 */
  readonly resultMissing: readonly string[];
}

export interface AnchorImportDeps {
  readonly source: RunbookAnchorSource;
  readonly ledger: RunbookAnchorLedger;
  readonly keys: ReadonlyMap<string, RunbookOperatorKey>;
  readonly alerts: OpsAlertStore;
  readonly nowMs: () => number;
}

/** 본문이 같으면 같은 앵커다(S3 쓰기 재시도가 같은 본문을 두 판으로 남겨도 한 줄이다) */
const eventKeyOf = (commandId: string, type: AnchorType, sha256: string): string => `runbook-anchor:${commandId}:${type}:${sha256}`;

interface NamedVersion extends AnchorVersion {
  readonly type: AnchorType;
}

type ImportOutcome = { readonly kind: 'appended' | 'already' } | { readonly kind: 'rejected'; readonly reason: AnchorRejectReason };

export class ImportRunbookAnchors {
  constructor(private readonly deps: AnchorImportDeps) {}

  async run(): Promise<AnchorImportRun> {
    const { versions, deleteMarkers } = await this.deps.source.listVersions();
    const failures: AnchorFailure[] = [];
    const fail = (v: AnchorVersion, reason: AnchorRejectReason): void => void failures.push({ objectKey: v.objectKey, versionId: v.versionId, reason });
    // 삭제 표시는 최신 읽기만 가릴 뿐 판은 남는다. 버킷 정책이 막는 일이라 생겼다면 드러낸다
    for (const m of deleteMarkers) fail(m, 'delete-marker');

    const commands = new Map<string, NamedVersion[]>();
    for (const v of versions) {
      const name = anchorNameOf(v.objectKey);
      if (!name) {
        fail(v, 'unknown-object');
        continue;
      }
      commands.set(name.commandId, [...(commands.get(name.commandId) ?? []), { ...v, type: name.type }]);
    }

    let appended = 0;
    let alreadyImported = 0;
    const unreadable: string[] = [];
    const resultMissing: string[] = [];
    const byFirstStored = [...commands].sort(([, a], [, b]) => earliest(a) - earliest(b));
    for (const [commandId, list] of byFirstStored) {
      const r = await this.#command(commandId, list);
      appended += r.appended;
      alreadyImported += r.alreadyImported;
      failures.push(...r.failures);
      if (r.unreadable) unreadable.push(commandId);
      else if (r.resultMissing) resultMissing.push(commandId);
    }
    await this.#alert(failures, unreadable);
    return { appended, alreadyImported, failures, unreadable, resultMissing };
  }

  /** 명령 하나의 판을 쓴 차례로 본다. 첫 유효한 묶음이 그 명령의 묶음이고, 결과는 그 묶음에만 잇는다 */
  async #command(commandId: string, list: readonly NamedVersion[]): Promise<{ appended: number; alreadyImported: number; failures: AnchorFailure[]; unreadable: boolean; resultMissing: boolean }> {
    const failures: AnchorFailure[] = [];
    const done = { appended: 0, already: 0 };
    let bundle: AnchorBundle | undefined;
    let hasResult = false;
    let sawResult = false;
    // 저장 시각은 초 단위라 같은 초의 묶음과 결과는 묶음이 먼저다(작업은 묶음을 쓴 뒤에만 보낸다)
    const ordered = [...list].sort((a, b) => a.storedAtMs - b.storedAtMs || Number(a.type === 'result') - Number(b.type === 'result'));
    for (const v of ordered) {
      let object;
      try {
        object = await this.deps.source.read(v);
      } catch {
        // 뒤의 결과를 '묶음 없음'으로 잘못 가리지 않게 이 명령은 여기서 멈추고 다음 실행에 맡긴다
        return { appended: done.appended, alreadyImported: done.already, failures, unreadable: true, resultMissing: false };
      }
      if (v.type === 'result') sawResult = true;
      const stored = checkStoredObject(object, v.storedAtMs);
      if (!stored.ok) {
        failures.push({ objectKey: v.objectKey, versionId: v.versionId, reason: stored.reason });
        continue;
      }
      const source: AnchorSource = { objectKey: v.objectKey, versionId: v.versionId, storedAtMs: v.storedAtMs, objectSha256: stored.value.sha256 };
      let outcome: ImportOutcome;
      if (v.type === 'intent') {
        const r = await this.#intent(source, object.body, commandId, bundle);
        outcome = r.outcome;
        bundle ??= r.bundle;
      } else {
        outcome = await this.#result(source, object.body, bundle);
        if (outcome.kind !== 'rejected') hasResult = true;
      }
      if (outcome.kind === 'rejected') failures.push({ objectKey: v.objectKey, versionId: v.versionId, reason: outcome.reason });
      else done[outcome.kind] += 1;
    }
    return { appended: done.appended, alreadyImported: done.already, failures, unreadable: false, resultMissing: bundle !== undefined && !hasResult && !sawResult && bundle.expiresAt < this.deps.nowMs() };
  }

  async #intent(source: AnchorSource, body: Buffer, commandId: string, accepted: AnchorBundle | undefined): Promise<{ outcome: ImportOutcome; bundle?: AnchorBundle }> {
    const parsed = parseIntent(body, commandId);
    if (!parsed.ok) return { outcome: { kind: 'rejected', reason: parsed.reason } };
    const { bundle } = parsed.value;
    if (accepted && accepted.bundleSha256 !== bundle.bundleSha256) return { outcome: { kind: 'rejected', reason: 'bundle-conflict' } };
    const eventKey = eventKeyOf(commandId, 'intent', source.objectSha256);
    const state = await this.deps.ledger.stateOf(eventKey, RUNBOOK_ANCHOR_INTENT, commandId);
    // 이미 넣은 묶음은 넣을 때 확인했다. 운영자 키를 바꾼 뒤 다시 돌려도 옛 묶음이 '모르는 키'가 되지 않는다
    if (state === 'imported') return { outcome: { kind: 'already' }, bundle };
    if (state === 'taken') return { outcome: { kind: 'rejected', reason: 'event-key-taken' } };
    const verified = verifyIntent(parsed.value, this.deps.keys, source.storedAtMs);
    if (!verified.ok) return { outcome: { kind: 'rejected', reason: verified.reason } };
    const keyIds = parsed.value.body.signatures.map((s) => s.keyId);
    return { outcome: await this.#append(eventKey, intentRecordOf(source, bundle, keyIds, this.deps.nowMs())), bundle };
  }

  async #result(source: AnchorSource, body: Buffer, bundle: AnchorBundle | undefined): Promise<ImportOutcome> {
    if (!bundle) return { kind: 'rejected', reason: 'intent-missing' };
    const parsed = parseResult(body, bundle);
    if (!parsed.ok) return { kind: 'rejected', reason: parsed.reason };
    const eventKey = eventKeyOf(bundle.commandId, 'result', source.objectSha256);
    const state = await this.deps.ledger.stateOf(eventKey, RUNBOOK_ANCHOR_RESULT, bundle.commandId);
    if (state === 'imported') return { kind: 'already' };
    if (state === 'taken') return { kind: 'rejected', reason: 'event-key-taken' };
    return this.#append(eventKey, resultRecordOf(source, bundle, parsed.value, this.deps.nowMs()));
  }

  async #append(eventKey: string, record: AnchorRecord): Promise<ImportOutcome> {
    return { kind: (await this.deps.ledger.append(eventKey, record)).duplicate ? 'already' : 'appended' };
  }

  /** 틀린 앵커가 있는 명령마다 경보 한 건. 원인이 사라진 명령의 경보는 푼다(읽지 못한 명령은 그대로 둔다) */
  async #alert(failures: readonly AnchorFailure[], unreadable: readonly string[]): Promise<void> {
    const keyOf = (id: string): string => `runbook-anchor:${id}`;
    const byKey = new Map<string, AnchorFailure[]>();
    for (const f of failures) {
      const key = keyOf(anchorNameOf(f.objectKey)?.commandId ?? 'unknown');
      byKey.set(key, [...(byKey.get(key) ?? []), f]);
    }
    const nowMs = this.deps.nowMs();
    for (const [eventKey, list] of byKey) {
      await this.deps.alerts.open({
        alertId: randomUUID(),
        eventKey,
        kind: RUNBOOK_ANCHOR_INVALID_ALERT,
        severity: 'SEV2',
        source: 'ops-svc',
        reason: '비상 런북 기록이 확인을 통과하지 못해 감사 체인에 넣지 않았다',
        detail: { failures: list.slice(0, ALERT_DETAIL_MAX), failureCount: list.length },
        nowMs,
      });
    }
    const keep = new Set([...byKey.keys(), ...unreadable.map(keyOf)]);
    for (const eventKey of await this.deps.alerts.openKeys(RUNBOOK_ANCHOR_INVALID_ALERT)) {
      if (!keep.has(eventKey)) await this.deps.alerts.resolve({ eventKey, kind: RUNBOOK_ANCHOR_INVALID_ALERT, reason: 'anchor-verified', nowMs });
    }
  }
}

const earliest = (list: readonly AnchorVersion[]): number => Math.min(...list.map((v) => v.storedAtMs));
