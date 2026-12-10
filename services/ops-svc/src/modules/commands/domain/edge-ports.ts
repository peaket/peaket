// F-02-6(동결 로컬) 명령 4·6의 바깥 세계 포트. 실제 AWS(WAF·CloudFront KeyValueStore)는 미실행이고,
// 시험·local은 Memory* 가짜를 쓴다. 이 파일은 프레임워크를 모른다.
// 정본: control-tower §5 'AWS WAF API'·'CDN 설정 API', ADR-0234 결정 5, ADR-0078 결정 2, ADR-0349 결정 9·10.

export type WafBlockPart = 'cidr' | 'asn';

/** WAF 적용이 어느 쪽에서 실패했는지 실행기가 `waf-unavailable:<part>`로 바꾼다 */
export class WafBlockApplyError extends Error {
  constructor(readonly part: WafBlockPart) {
    super(`waf-${part}`);
    this.name = 'WafBlockApplyError';
  }
}

export interface WafBlockInput {
  readonly cidrs: readonly string[];
  readonly asns: readonly number[];
  readonly expiresAtMs: number;
}

export interface WafBlockRemaining {
  readonly cidrs: readonly string[];
  readonly asns: readonly number[];
}

/**
 * 명령 4의 관제용 IP 집합·ASN 목록 포트. apply는 멱등이고, release는 그 명령이 소유한 항목 가운데
 * 다른 살아 있는 명령이 막지 않는 것만 뺀다(가짜는 명령 ID별 소유를 기억한다).
 */
export interface WafBlocks {
  apply(commandId: string, block: WafBlockInput): Promise<void>;
  release(commandId: string): Promise<void>;
  remaining(commandId: string): Promise<WafBlockRemaining>;
}

/**
 * ASN 쓰기 전용 작은 함수의 포트(ADR-0234와 같은 결, control-tower §5 'AWS WAF API'). ASN은 IP 집합에 담을 수 없어
 * 미리 만든 WAF 규칙의 목록을 이 함수가 바꾼다. CIDR은 `WafIpSets`가 맡으므로 이 포트는 CIDR을 다루지 않는다.
 * 실제 AWS 함수·IAM은 `[가정]`·`미실행`이고 구간 5(F-09-4)가 잇는다. 이 포트의 어댑터는 실행기에 직접 넣지 않고,
 * local·시험의 WAF 전체 가짜(`MemoryWafBlocks`)가 ASN까지 받는다.
 */
export interface WafAsnBlocks {
  /** 그 명령의 ASN 목록을 만료 시각과 함께 멱등으로 쓴다 */
  applyAsns(commandId: string, block: Pick<WafBlockInput, 'asns' | 'expiresAtMs'>): Promise<void>;
  /** 그 명령이 소유한 ASN만 뺀다(다른 명령의 같은 ASN은 남긴다) */
  releaseAsns(commandId: string): Promise<void>;
  /** 그 명령이 아직 소유한 ASN 목록 */
  remainingAsns(commandId: string): Promise<readonly number[]>;
}

/** 엣지 저장소 mode:entry 값(엣지 함수가 읽는 꼴 그대로) */
export interface EntryModeValue {
  readonly on: boolean;
  readonly expireAtMs: number;
}

/** 엣지 저장소 쓰기 포트(ADR-0234의 쓰기 전용 작은 함수 자리) */
export interface EntryModeStore {
  write(value: EntryModeValue): Promise<void>;
  read(): Promise<EntryModeValue | undefined>;
}

/** CloudFront 설정 가짜·실제 어댑터가 함께 쓰는 상태. 실제 CloudFront는 미실행 */
export interface CdnOriginGroup {
  readonly failoverCodes: readonly number[];
  readonly connectionTimeoutMs: number;
  readonly attempts: number;
}

export interface CdnEdgeState {
  readonly queueFilesOrigin: 'ORIGIN_GROUP' | 'S3_FALLBACK';
  readonly queueEntryResponse: 'ORIGIN' | 'SOLD_OUT_STATIC';
  readonly originGroup: CdnOriginGroup;
}

export interface CdnEdgeChange {
  readonly stateMirrorFixed?: boolean;
  readonly soldOutStatic?: boolean;
}

/** CloudFront 설정 포트(명령 6 S3 사본 고정·매진 정적 응답) */
export interface CdnEdgeSettings {
  read(): Promise<CdnEdgeState>;
  apply(change: CdnEdgeChange): Promise<CdnEdgeState>;
}
