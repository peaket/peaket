// 런북 제어 명령 CLI(F-02-7, 계획 6.2·6.6, docs/features/control-tower.md §5). draft → sign → run.
// 실제 KMS·S3는 deps 포트가 맡고, 이 파일은 묶음 모양·서명·사전 검증·감사 순서·전송만 한다.
// draft는 프리셋으로 묶음을 만들고, commander들이 sign으로 각자 서명하며, run이 감사 intent를 남긴 뒤 받는 서비스마다 제어 gRPC로 보내고 감사 result에 결과를 남긴다.
// 끝 코드: 0 적용, 2 사용법·모양 오류, 3 서명 확인 실패, 4 전송 실패·부분 적용, 5 받는 쪽 거부, 6 감사·KMS·주소 같은 바깥 의존 실패.
// 시험은 test/f027-runbook-cli-control.test.ts(RB-35 진입점을 거치는 control 갈래)와 test/f027-s3-audit-sink.test.ts가 본다.
import { parseArgs } from 'node:util';
import { canonicalizeRunbook, type Clock, parseRunbookControl, RUNBOOK_BUNDLE_VALID_MS, RUNBOOK_REASON_MAX, runbookApprovalOf, type RunbookControlBundle, type RunbookService, type RunbookSignature, uuidv7, verifyRunbookControl } from '@peaket/platform';
import { keyForSigner, type CommanderKeyLike, operatorKeysOf } from './keys.js';
import { isControlPreset, type ControlPreset, type RunbookAuditResult, type RunbookAuditSink, type RunbookControlTransport } from '../domain/ports.js';
import { buildPreset, PresetError } from '../domain/presets.js';

export interface ControlCliDeps {
  readonly clock: Clock;
  readonly keys: ReadonlyMap<string, CommanderKeyLike> | null;
  readonly readFile: (path: string) => string;
  readonly writeFile: (path: string, content: string) => void;
  readonly print: (line: string) => void;
  readonly kmsSign: (keyId: string, message: Buffer) => Promise<Buffer>;
  readonly newCommandId?: () => string;
  readonly defaultSigningKey?: string;
  readonly control?: RunbookControlTransport;
  readonly audit?: RunbookAuditSink;
  readonly controlAddresses?: Partial<Record<RunbookService, readonly string[]>>;
  readonly allowSimulator?: boolean;
}

class ControlCliError extends Error {
  constructor(message: string, readonly code = 2) {
    super(message);
  }
}

const EXIT = { ok: 0, usage: 2, verify: 3, timeout: 4, rejected: 5, external: 6 } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface SignedControlFile {
  bundle: RunbookControlBundle;
  signatures: { keyId: string; signature: string }[];
}

/** 결과의 applied·failed 줄. replayed는 받는 쪽이 '이미 적용됨'으로 답한 줄이다 */
interface AuditApplied {
  service: string;
  address: string;
  podName: string;
  appliedVersion: number;
  appliedAtMs: number;
  replayed?: true;
}
interface AuditFailed {
  service: string;
  address: string;
  reason: string;
}

/**
 * gRPC 오류를 감사 결과의 사유 글로 옮긴다.
 * DEADLINE_EXCEEDED(4)는 send-deadline, UNAUTHENTICATED(16)는 rejected:…(받는 쪽 거부), UNAVAILABLE(14)은 unavailable:…이다.
 * ALREADY_EXISTS(6)는 'conflict'일 때만 conflict이고, 나머지는 replayed(이미 적용됨)로 센다(계획 §3.3). 그 밖의 코드는 send-failed다.
 */
function failureReasonOf(err: unknown): string {
  const code = (err as { code?: number }).code;
  const message = err instanceof Error ? err.message : '';
  const details = (err as { details?: unknown }).details;
  const text = typeof details === 'string' && details !== '' ? details : message;
  switch (code) {
    case 4:
      return 'send-deadline';
    case 16:
      return `rejected:${text || 'rejected'}`;
    case 6:
      return text === 'conflict' || message.endsWith('conflict') ? 'conflict' : 'replayed';
    case 14:
      return `unavailable:${text || 'unavailable'}`;
    default:
      return 'send-failed';
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readJson(deps: ControlCliDeps, path: string): unknown {
  let v: unknown;
  try {
    v = JSON.parse(deps.readFile(path));
  } catch {
    throw new ControlCliError(`파일을 읽지 못했다: ${path}`, EXIT.usage);
  }
  return v;
}

function readControlFile(deps: ControlCliDeps, path: string): { raw: Record<string, unknown>; bundle: RunbookControlBundle; signatures: RunbookSignature[] } {
  const raw = readJson(deps, path);
  if (!isObject(raw) || !isObject(raw.bundle) || typeof raw.bundle.kind !== 'string' || !Array.isArray(raw.signatures)) {
    throw new ControlCliError(`런북 묶음 모양이 아니다: ${path}`, EXIT.usage);
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(canonicalizeRunbook(raw.bundle), 'utf8');
  } catch {
    throw new ControlCliError(`런북 묶음 값이 규칙에 맞지 않는다: ${path}`, EXIT.usage);
  }
  const parsed = parseRunbookControl(bytes);
  if (!parsed.ok) throw new ControlCliError(`런북 묶음이 규칙에 맞지 않는다: ${parsed.reason}`, parsed.reason === 'not-canonical' ? EXIT.usage : EXIT.verify);
  const signatures: RunbookSignature[] = [];
  for (const s of raw.signatures as unknown[]) {
    if (!isObject(s) || typeof s.keyId !== 'string' || typeof s.signature !== 'string') throw new ControlCliError(`서명 모양이 틀렸다: ${path}`, EXIT.usage);
    signatures.push({ keyId: s.keyId, signature: Buffer.from(s.signature, 'base64') });
  }
  return { raw, bundle: parsed.bundle, signatures };
}

/** 파일이 런북 제어 묶음인지(bundle.kind가 있는 꼴) 파일만 보고 가른다(RB-35 묶음과 구분) */
export function isControlFile(deps: ControlCliDeps, path: string | undefined): boolean {
  if (!path) return false;
  try {
    const v = JSON.parse(deps.readFile(path));
    return isObject(v) && isObject(v.bundle) && typeof v.bundle.kind === 'string';
  } catch {
    return false;
  }
}

function paramsOf(list: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const kv of list) {
    const i = kv.indexOf('=');
    if (i <= 0) throw new ControlCliError(`--param은 키=값이다: ${kv}`);
    out.set(kv.slice(0, i), kv.slice(i + 1));
  }
  return out;
}

/** 프리셋으로 서명 전 묶음을 만든다. 만든 뒤 parseRunbookControl로 모양을 한 번 더 확인한다 */
function draft(args: string[], deps: ControlCliDeps): number {
  const preset = args[0] as ControlPreset;
  if (!isControlPreset(preset)) throw new ControlCliError(`알 수 없는 프리셋이다: ${preset ?? '(없음)'}`);
  const { values } = parseArgs({
    args: args.slice(1),
    options: { event: { type: 'string' }, scope: { type: 'string' }, param: { type: 'string', multiple: true }, reason: { type: 'string' }, 'command-id': { type: 'string' }, out: { type: 'string' } },
  });
  if (!values.out || !values.reason) throw new ControlCliError('--reason·--out이 필요하다');
  if (values.reason.length === 0 || values.reason.length > RUNBOOK_REASON_MAX) throw new ControlCliError(`--reason은 1~${RUNBOOK_REASON_MAX}자다`);
  if (values.scope !== undefined && values.scope !== 'platform') throw new ControlCliError('--scope는 platform뿐이다');
  if (values.scope === 'platform' && values.event !== undefined) throw new ControlCliError('--event와 --scope platform은 함께 쓸 수 없다');
  const issuedAt = deps.clock.now();
  const built = buildPreset(preset, {
    ...(values.event !== undefined ? { eventId: values.event } : {}),
    platform: values.scope === 'platform',
    params: paramsOf(values.param ?? []),
    issuedAt,
    allowSimulator: deps.allowSimulator ?? false,
  });
  const commandId = values['command-id'] ?? deps.newCommandId?.() ?? uuidv7(deps.clock);
  const bundle: RunbookControlBundle = {
    v: 1,
    commandId,
    kind: built.kind,
    scope: built.scope,
    version: issuedAt,
    reason: values.reason,
    issuedAt,
    expiresAt: issuedAt + RUNBOOK_BUNDLE_VALID_MS,
    requests: built.requests,
  };
  const canonical = canonicalizeRunbook(bundle);
  const parsed = parseRunbookControl(Buffer.from(canonical, 'utf8'));
  if (!parsed.ok) throw new ControlCliError(`만든 묶음이 규칙에 맞지 않는다: ${parsed.reason}`);
  deps.writeFile(values.out, `${JSON.stringify({ bundle, signatures: [] }, null, 2)}\n`);
  deps.print(`만들었다: ${values.out} (명령 ID ${commandId}, 유효 5분). 서명할 사람이 각자 sign 한다.`);
  return EXIT.ok;
}

/** 서명자 키를 찾아 정규화 바이트에 KMS로 서명하고, 같은 keyId의 옛 서명을 바꿔 쓴다 */
async function sign(args: string[], deps: ControlCliDeps): Promise<number> {
  const { values } = parseArgs({ args, options: { in: { type: 'string' }, signer: { type: 'string' }, key: { type: 'string' } } });
  if (!values.in || !values.signer) throw new ControlCliError('--in·--signer가 필요하다');
  const found = keyForSigner(deps.keys, values.signer);
  if (!found) throw new ControlCliError(`운영자 키를 찾지 못했다: ${values.signer}`, EXIT.verify);
  const { bundle, signatures } = readControlFile(deps, values.in);
  const bytes = Buffer.from(canonicalizeRunbook(bundle), 'utf8');
  deps.print(`서명할 내용: ${bundle.kind}, 범위 ${bundle.scope}, 사유 "${bundle.reason}", 요청 ${JSON.stringify(bundle.requests)}`);
  const kmsKey = values.key ?? found.key.kmsKeyArn ?? deps.defaultSigningKey ?? values.signer;
  let sig: Buffer;
  try {
    sig = await deps.kmsSign(kmsKey, bytes);
  } catch {
    throw new ControlCliError('KMS 서명에 실패했다', EXIT.external);
  }
  const keyId = found.key.id ?? found.mapKey;
  const next = [
    ...signatures.filter((s) => s.keyId !== keyId).map((s) => ({ keyId: s.keyId, signature: s.signature.toString('base64') })),
    { keyId, signature: sig.toString('base64') },
  ];
  deps.writeFile(values.in, `${JSON.stringify({ bundle, signatures: next }, null, 2)}\n`);
  deps.print(`서명했다: ${values.signer} (지금 ${next.length}명)`);
  return EXIT.ok;
}

/**
 * 이 프리셋의 결과가 있어야 하는 받는 서비스 집합(계획 6.2).
 * 판매 일시정지는 세 곳(purchase-svc·admission-ctrl·queue-svc)이 모두 적용해야 하고,
 * 대체 결제사 전환은 payment-svc와 admission-ctrl 둘이다. 모르는 종류면 null이다(서명 확인 실패로 끝낸다).
 */
function expectedServicesOf(kind: string): readonly RunbookService[] | null {
  switch (kind) {
    case 'CONTROL_KIND_SALE_PAUSE':
      return ['purchase-svc', 'admission-ctrl', 'queue-svc'];
    case 'CONTROL_KIND_ADMISSION_PAUSE':
    case 'CONTROL_KIND_AUTOMATION_STOP':
      return ['admission-ctrl'];
    case 'CONTROL_KIND_PG_SWITCH':
      return ['payment-svc', 'admission-ctrl'];
    case 'CONTROL_KIND_ENTRY_PAUSE_RELEASE':
      return ['payment-svc'];
    default:
      return null;
  }
}

/** 순서와 겹침을 무시하고 두 서비스 목록이 같은 집합인가 */
const sameServiceSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...b].sort().every((v, i) => [...a].sort()[i] === v);

/** 보낼 묶음과 서명한 바이트 */
interface SignedControl {
  readonly bundle: RunbookControlBundle;
  readonly bytes: Buffer;
  readonly signatures: RunbookSignature[];
}

/** 주소마다 보낸 결과를 모으는 줄 */
interface SendTally {
  readonly applied: AuditApplied[];
  readonly failed: AuditFailed[];
}

/** 받는 서비스 집합과 서명을 확인한다. 맞으면 묶음 바이트의 해시, 틀리면 까닭을 출력하고 null */
function verifiedDigestOf(signed: SignedControl, services: readonly RunbookService[], deps: ControlCliDeps): string | null {
  const { bundle, bytes, signatures } = signed;
  const keys = operatorKeysOf(deps.keys);
  if (!keys) throw new ControlCliError('공개키 목록이 없다(PEAKET_RUNBOOK_COMMANDER_KEYS)', EXIT.verify);
  const expected = expectedServicesOf(bundle.kind);
  if (!expected || !sameServiceSet(services, expected)) {
    deps.print('서명 확인 실패: mismatch');
    return null;
  }
  const first = services[0];
  if (!first) throw new ControlCliError('묶음에 받는 서비스가 없다', EXIT.verify);
  const verified = verifyRunbookControl({
    bundle,
    bytes,
    signatures,
    keys,
    service: first,
    request: { commandId: bundle.commandId, kind: bundle.kind, scope: bundle.scope, version: bundle.version, desiredStateJson: JSON.stringify(bundle.requests[first]) },
    nowMs: deps.clock.now(),
  });
  if (verified.ok) return verified.digest;
  deps.print(`서명 확인 실패: ${verified.reason}`);
  if (verified.reason === 'expired') deps.print('묶음이 만료됐다. 새 명령 ID로 다시 만들어야 한다.');
  return null;
}

/** 같은 명령 ID의 앞 실행 결과. 다른 묶음의 결과면 던진다 */
async function readEarlierResult(audit: RunbookAuditSink, commandId: string, digest: string): Promise<RunbookAuditResult | null> {
  let earlier: RunbookAuditResult | null;
  try {
    earlier = await audit.readResult(commandId);
  } catch {
    throw new ControlCliError('감사 sink를 읽지 못했다', EXIT.external);
  }
  if (earlier?.bundleSha256 !== undefined && earlier.bundleSha256 !== digest) {
    // 앞 결과의 적용 줄을 다른 묶음의 결과에 합치지 않는다
    throw new ControlCliError(`같은 명령 ID의 다른 묶음이 이미 실행됐다. 새 명령 ID로 다시 만든다 (명령 ID ${commandId})`, EXIT.verify);
  }
  return earlier;
}

/** 주소 하나에 보내고 결과를 tally에 더한다(전송 실패는 던지지 않고 실패 줄로 남긴다) */
async function sendOne(control: RunbookControlTransport, signed: SignedControl, service: string, address: string, tally: SendTally): Promise<void> {
  const { bundle, bytes, signatures } = signed;
  const desired = bundle.requests[service];
  if (desired === undefined) {
    tally.failed.push({ service, address, reason: 'mismatch' });
    return;
  }
  try {
    const ack = await control.send(address, {
      commandId: bundle.commandId,
      scope: bundle.scope,
      kind: bundle.kind,
      version: bundle.version,
      desiredStateJson: JSON.stringify(desired),
      canonicalBundle: bytes,
      signatures,
    });
    tally.applied.push({ service, address, podName: ack.podName, appliedVersion: ack.appliedVersion, appliedAtMs: ack.appliedAtMs });
  } catch (err) {
    const reason = failureReasonOf(err);
    if (reason === 'replayed') {
      // 받는 쪽이 '이미 적용됨'으로 답한 주소는 적용으로 센다(계획 §3.3). 판은 묶음 version이다
      tally.applied.push({ service, address, podName: '', appliedVersion: bundle.version, appliedAtMs: 0, replayed: true });
    } else {
      tally.failed.push({ service, address, reason });
    }
  }
}

/** 처음 실행: 주소가 다 있는지 보고 intent를 남긴 뒤 모든 주소에 보낸다. intent를 못 남기면 보내지 않고 false */
async function sendToAll(control: RunbookControlTransport, audit: RunbookAuditSink, signed: SignedControl, services: readonly RunbookService[], deps: ControlCliDeps, tally: SendTally): Promise<boolean> {
  const { bundle, bytes, signatures } = signed;
  for (const service of services) {
    if (!deps.controlAddresses?.[service]?.length) throw new ControlCliError(`받는 쪽 주소가 없다: ${service}`, EXIT.external);
  }
  try {
    await audit.writeIntent({
      v: 1,
      type: 'intent',
      commandId: bundle.commandId,
      services: [...services].sort(),
      canonicalBundle: bytes.toString('base64'),
      signatures: signatures.map((s) => ({ keyId: s.keyId, signature: s.signature.toString('base64') })),
      issuedAt: bundle.issuedAt,
      expiresAt: bundle.expiresAt,
      writtenAtMs: deps.clock.now(),
    });
  } catch {
    deps.print('감사 기록을 남기지 못해 보내지 않았다');
    return false;
  }
  for (const service of services) {
    for (const address of deps.controlAddresses![service]!) await sendOne(control, signed, service, address, tally);
  }
  return true;
}

/** PARTIAL·FAILED 뒤: 앞 applied는 그대로 두고 이전 failed 주소에만 같은 ID·판·서명으로 다시 보낸다(계획 §3.3). 다시 보낼 주소가 없으면 false */
async function resendFailed(control: RunbookControlTransport, signed: SignedControl, earlier: RunbookAuditResult, deps: ControlCliDeps, tally: SendTally): Promise<boolean> {
  const { commandId } = signed.bundle;
  if (earlier.failed.length === 0) {
    deps.print(`이전 결과: ${earlier.outcome}. 다시 보낼 실패 주소가 없어 보내지 않았다 (명령 ID ${commandId})`);
    return false;
  }
  tally.applied.push(...earlier.applied);
  deps.print(`이전 결과: ${earlier.outcome}. 실패한 주소 ${earlier.failed.length}곳에만 다시 보낸다 (명령 ID ${commandId}).`);
  for (const target of earlier.failed) await sendOne(control, signed, target.service, target.address, tally);
  return true;
}

/** 모두 적용이면 APPLIED, 일부면 PARTIAL, 하나도 없으면 모두 받는 쪽 거부일 때만 REJECTED이고 나머지는 FAILED */
function outcomeOf({ applied, failed }: SendTally): RunbookAuditResult['outcome'] {
  if (failed.length === 0) return 'APPLIED';
  if (applied.length > 0) return 'PARTIAL';
  return failed.every((f) => f.reason.startsWith('rejected:') || f.reason === 'conflict') ? 'REJECTED' : 'FAILED';
}

/**
 * 서명 확인 → 받는 서비스 집합 확인 → 이전 감사 결과 확인 → intent 기록 → 주소마다 전송 → result 기록 순서로 돈다.
 * 이전 결과가 PARTIAL·FAILED면 앞서 적용된 줄은 그대로 두고 실패한 주소에만 같은 명령 ID·판·서명으로 다시 보낸다(계획 §3.3).
 * 전송 실패는 PARTIAL·FAILED 결과를 남기고 4로, 모두 받는 쪽 거부면 REJECTED를 남기고 5로 끝난다.
 * 감사 sink·전송 포트·받는 쪽 주소가 없거나 감사 읽기·쓰기에 실패하면 6이다(intent를 못 쓰면 보내지 않는다).
 */
async function run(args: string[], deps: ControlCliDeps): Promise<number> {
  const { values } = parseArgs({ args, options: { in: { type: 'string' } } });
  if (!values.in) throw new ControlCliError('--in이 필요하다');
  const { bundle, signatures } = readControlFile(deps, values.in);
  const signed: SignedControl = { bundle, bytes: Buffer.from(canonicalizeRunbook(bundle), 'utf8'), signatures };
  const services = Object.keys(bundle.requests) as RunbookService[];
  const digest = verifiedDigestOf(signed, services, deps);
  if (digest === null) return EXIT.verify;
  if (!deps.audit) throw new ControlCliError('감사 sink가 없다', EXIT.external);
  const earlier = await readEarlierResult(deps.audit, bundle.commandId, digest);
  if (earlier?.outcome === 'APPLIED') {
    deps.print(`이미 적용됐다: APPLIED (명령 ID ${bundle.commandId})`);
    return EXIT.ok;
  }
  if (earlier?.outcome === 'REJECTED') {
    deps.print(`이전 결과: REJECTED (명령 ID ${bundle.commandId})`);
    return EXIT.rejected;
  }
  if (!deps.control) throw new ControlCliError('제어 전송 포트가 없다', EXIT.external);

  const tally: SendTally = { applied: [], failed: [] };
  const sent = earlier ? await resendFailed(deps.control, signed, earlier, deps, tally) : await sendToAll(deps.control, deps.audit, signed, services, deps, tally);
  if (!sent) return EXIT.external;

  const { applied, failed } = tally;
  const outcome = outcomeOf(tally);
  const postReviewRequired = runbookApprovalOf(bundle) === 'ONE_COMMANDER';
  try {
    await deps.audit.writeResult({
      v: 1,
      type: 'result',
      commandId: bundle.commandId,
      bundleSha256: digest,
      outcome,
      applied,
      failed,
      postReviewRequired,
      finishedAtMs: deps.clock.now(),
    });
  } catch {
    deps.print(`결과를 남기지 못했다. 명령 ${bundle.commandId}은 적용됐을 수 있다.`);
    return EXIT.external;
  }
  for (const a of applied) deps.print(`적용됐다: ${a.service} ${a.address} (판 ${a.appliedVersion})`);
  for (const f of failed) deps.print(`실패: ${f.service} ${f.address} (${f.reason})`);
  if (postReviewRequired) deps.print('사후 검토 보고서 할 일이 생겼다(48시간).');
  if (outcome === 'APPLIED') return EXIT.ok;
  return outcome === 'PARTIAL' || outcome === 'FAILED' ? EXIT.timeout : EXIT.rejected;
}

/** control 갈래만 처리한다(호출자는 rb35 갈래와 구분해 부른다) */
export async function runControlCli(argv: string[], deps: ControlCliDeps): Promise<number> {
  const [sub, ...rest] = argv;
  try {
    if (sub === 'draft') return draft(rest, deps);
    if (sub === 'sign') return await sign(rest, deps);
    if (sub === 'run') return await run(rest, deps);
    throw new ControlCliError(`알 수 없는 명령이다: ${sub ?? '(없음)'}`);
  } catch (e) {
    if (e instanceof ControlCliError) {
      deps.print(e.message);
      return e.code;
    }
    if (e instanceof PresetError) {
      deps.print(e.message);
      return e.code;
    }
    if (e instanceof TypeError) {
      deps.print(e.message);
      return EXIT.usage;
    }
    throw e;
  }
}

export { isControlPreset };
