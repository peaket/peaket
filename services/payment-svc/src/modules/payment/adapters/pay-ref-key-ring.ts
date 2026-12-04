// 결제 수단 연결값의 라벨 키 pay(docs/features/payment.md §2.1 '라벨 키', docs/security/secrets-and-keys.md '조사용 가명 키 셋', BUILD_ORDER HOT-145·HOT-146, ADR-0428).
// invRef(라벨, 값) = "k" + 판 + "." + base64url(HMAC-SHA256(라벨 키, 값))이고, 계산·받기·수명·다시 받기·지문은 identity-svc·trust-svc와 같은
// 공용 라벨 키 링(packages/platform의 InvRefKeyRing, ADR-0251)이 한다. 이 파일은 pay 라벨 하나의 설정 읽기와 '비운 까닭'(ADR-0428 결정 2)만 더한다.
// 설정: KMS 키 PEAKET_INV_REF_PAY_KMS_KEY(키 ID나 키 ARN, 별칭은 시작 실패)가 먼저이고, 없으면 라벨 키 값 PEAKET_INV_REF_PAY_KEY(local·ci·demo에서만)다.
// 둘 다 없으면 경고하고 연결값을 늘 비운다(결제는 막지 않고 지표 NO_KEY로 센다). 옛 판 이음 설정(…_PREVIOUS_*)은 아직 읽지 않는다(ADR-0428 결정 1).
// 라벨 키는 비공개 칸(공용 링 안)에만 둔다. 객체를 로그로 찍거나 JSON으로 바꿔도 실리지 않는다([ASVS v5.0.0-16.2.5]).
import { type Clock, InvRefKeyRing, type LabelMacClient, type LabelSource, systemClock } from '@peaket/platform';
import type { PayLabelKeyMissing, PaymentMethodRefs } from '../domain/ports.js';
import { isKmsAlias, kmsEndpointFromEnv } from './kms-clients.js';

const LABEL = 'pay';
const KEY_ENV = 'PEAKET_INV_REF_PAY_KEY';
const VERSION_ENV = 'PEAKET_INV_REF_PAY_KEY_VERSION';
const KMS_ENV = 'PEAKET_INV_REF_PAY_KMS_KEY';
/** 라벨 키 값 설정을 받는 환경(identity-svc 라벨 키와 같다). 운영·스테이징은 KMS 키만 */
const KEY_VALUE_ENVS: ReadonlySet<string> = new Set(['local', 'ci', 'demo']);
const KEY_BYTES = 32;

/** 로컬 값(시험·local·ci·demo) 또는 KMS HMAC_256 키(판마다 다른 키) */
type PayKeySource = { key: Uint8Array; version: number } | { kmsKeyId: string; version: number; client: LabelMacClient; clock?: Clock };

export class PayRefKeyRing implements PaymentMethodRefs {
  /** 설정이 없으면 없다(늘 비우고 까닭은 NO_KEY) */
  readonly #ring: InvRefKeyRing<typeof LABEL> | undefined;
  /** 공용 링이 마지막으로 비운 까닭(받은 적이 없으면 KMS_ERROR) */
  #lastMissing: PayLabelKeyMissing = 'KMS_ERROR';

  /**
   * 설정에서 만든다. 경고는 부른 쪽이 로그로 남긴다. 받기는 start()로 켠다.
   * @param o.macClient KMS 키 설정일 때 GenerateMac 클라이언트를 만든다(흉내 서버 주소를 받는다). 시작 파일이 kmsMacClient를, 시험이 대역을 넣는다
   * @throws Error 라벨 키 값이 local·ci·demo 밖에 있음, PEAKET_KMS_ENDPOINT가 local·ci 밖에 있음, KMS 별칭, KMS 키인데 macClient 없음,
   *   32바이트가 아님, 판이 양의 정수가 아님(시작 실패). 글에 키 값을 싣지 않는다
   */
  static fromEnv(env: Record<string, string | undefined>, o: { clock?: Clock; macClient?: (endpoint: string | undefined) => LabelMacClient } = {}): { ring: PayRefKeyRing; warnings: string[] } {
    const endpoint = kmsEndpointFromEnv(env);
    const kmsKeyId = env[KMS_ENV];
    if (kmsKeyId) {
      // KMS 키 설정이 값 설정보다 먼저다(값 설정은 읽지 않는다, payment.md §2.1 '라벨 키')
      if (isKmsAlias(kmsKeyId)) throw new Error(`${KMS_ENV}는 KMS 키 ID나 키 ARN이다(별칭은 받지 않는다)`);
      if (!o.macClient) throw new Error(`${KMS_ENV}가 있으면 KMS GenerateMac 클라이언트가 있어야 한다`);
      const version = versionOf(env[VERSION_ENV]);
      return { ring: new PayRefKeyRing({ kmsKeyId, version, client: o.macClient(endpoint), ...(o.clock ? { clock: o.clock } : {}) }), warnings: [] };
    }
    const raw = env[KEY_ENV];
    if (raw) {
      const peaketEnv = env.PEAKET_ENV ?? 'prod';
      if (!KEY_VALUE_ENVS.has(peaketEnv)) throw new Error(`${KEY_ENV}(라벨 키 값)는 ${[...KEY_VALUE_ENVS].join('·')}에서만 쓴다. 운영은 ${KMS_ENV}`);
      const key = Buffer.from(raw, 'base64');
      if (key.length !== KEY_BYTES) throw new Error(`${KEY_ENV}는 base64 ${KEY_BYTES}바이트여야 한다`);
      return { ring: new PayRefKeyRing({ key, version: versionOf(env[VERSION_ENV]) }), warnings: [] };
    }
    return { ring: new PayRefKeyRing(), warnings: [`${KMS_ENV}·${KEY_ENV}가 없어 결제 수단 연결값을 늘 비운다(payment §2.1)`] };
  }

  /**
   * 없으면 라벨 키 없음(늘 비운다). 로컬 값은 늘 쓰고, KMS 키는 start() 뒤에 받는다.
   * @throws Error 키가 32바이트가 아님, 판이 양의 정수가 아님, KMS 별칭
   */
  constructor(o?: PayKeySource) {
    if (o === undefined) {
      this.#ring = undefined;
      return;
    }
    const source: LabelSource<typeof LABEL> = 'key' in o ? { label: LABEL, version: o.version, key: Buffer.from(o.key) } : { label: LABEL, version: o.version, kmsKeyId: o.kmsKeyId };
    this.#ring = new InvRefKeyRing<typeof LABEL>({
      sources: [source],
      clock: ('clock' in o ? o.clock : undefined) ?? systemClock,
      ...('client' in o ? { client: o.client } : {}),
      // 공용 링은 비울 때마다 까닭을 알린다. 세는 일은 부르는 쪽(paymentMethodLinkOf → 연결값 지표)이 하므로 까닭만 적어 둔다
      onMissing: (_label, reason) => {
        this.#lastMissing = reason;
      },
    });
  }

  /** invRef("pay", 값). 라벨 키가 없거나 받은 지 10분 [가정]이 지났으면 undefined */
  ref(value: string): string | undefined {
    return this.#ring?.ref(LABEL, value);
  }

  /** ref가 undefined를 돌려준 까닭: 설정 없음 NO_KEY, 받은 적 없거나 KMS 오류 KMS_ERROR, KMS 한도 초과 THROTTLED */
  missingReason(): PayLabelKeyMissing {
    return this.#ring === undefined ? 'NO_KEY' : this.#lastMissing;
  }

  /**
   * KMS 라벨 키를 지금 받고 그 뒤 정기적으로 다시 받는다(공용 링의 start, 값은 secrets-and-keys '조사용 가명 키 셋'). KMS 키가 아니면 바로 ready다.
   * ready는 첫 받기가 끝나거나 waitMs가 지나면 풀리고 거부되지 않는다(KMS가 느려도 시작을 막지 않는다). stop은 다시 받기를 멈춘다
   */
  start(o?: { everyMs?: number; waitMs?: number; retryDelaysMs?: readonly number[]; random?: () => number }): { stop(): void; ready: Promise<void> } {
    return this.#ring?.start(o) ?? { stop: () => {}, ready: Promise.resolve() };
  }

  /** 라벨 키 지문(고정 문구의 invRef 앞 8자, 키 값이 아니다)을 알릴 곳. 이미 가진 키는 바로 알린다(시작 파일이 시작 로그와 inv_ref_key_info에 잇는다) */
  onFingerprint(f: (version: number, fingerprint: string) => void): this {
    this.#ring?.onFingerprint((_label, version, fingerprint) => f(version, fingerprint));
    return this;
  }

  /** 라벨 키를 받지 못할 때마다 부른다(시작 파일이 경고 로그에 잇는다. err의 글은 로그에 싣지 않는다) */
  onRefreshError(f: (reason: 'KMS_ERROR' | 'THROTTLED', err: unknown) => void): this {
    this.#ring?.onRefreshError((_label, reason, err) => f(reason === 'THROTTLED' ? 'THROTTLED' : 'KMS_ERROR', err));
    return this;
  }

  toJSON(): string {
    return '[PayRefKeyRing]';
  }
}

function versionOf(raw: string | undefined): number {
  const text = raw ?? '1';
  const version = Number(text);
  if (!/^[1-9][0-9]*$/.test(text) || !Number.isSafeInteger(version)) throw new Error(`${VERSION_ENV}의 판은 양의 정수다`);
  return version;
}
