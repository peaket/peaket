// 후보 묶음 규칙의 기준값과 배포된 규칙 판(docs/features/forensic-replay.md §3.2·§6.7.3).
// 정식 후보 계산은 여기 있는 판만 쓴다. 규칙을 바꾸려면 새 판을 이 파일에 더해 배포한다.

export interface RuleThresholds {
  /** R2: 같은 단계를 이 시간(밀리초) 안에 밟은 계정들을 동시 행동으로 본다 */
  readonly syncWindowMs: number;
  /** R2: 동시 행동이 이만큼의 단계에서 나와야 신호다 */
  readonly syncMinSteps: number;
  /** R3: 창 안에서 같은 IP·기기를 쓴 계정이 이만큼이면 속도 신호다 */
  readonly velocityMinAccounts: number;
  /** R3: 같은 IP·기기의 속도를 재는 창(분) */
  readonly velocityWindowMinutes: number;
  /** R1 약한 연결: 같은 IP를 이 시간(분) 안에 쓴 계정들을 잇는다 */
  readonly ipWindowMinutes: number;
  /** R1 약한 연결: 한 값에 이보다 많은 계정이면 통신사의 공용 주소일 수 있어 잇지 않는다 */
  readonly weakGroupMaxAccounts: number;
  /** R1 강한 연결: 결제 수단 하나를 이만큼의 계정이 쓰면 강한 연결이다. 그보다 적으면 약한 연결이다 */
  readonly paymentStrongMinAccounts: number;
  /** R4: 판매 시작부터 단계까지 걸린 시간의 하위 몇 %를 빠르다고 보는가 */
  readonly timingPercent: number;
}

export interface RuleSet {
  readonly version: string;
  readonly thresholds: RuleThresholds;
}

export const RULE_VERSION = 'fraud-rules-v1';

const RULE_SETS: Readonly<Record<string, RuleThresholds>> = {
  [RULE_VERSION]: {
    syncWindowMs: 200,
    syncMinSteps: 3,
    velocityMinAccounts: 5,
    velocityWindowMinutes: 10,
    ipWindowMinutes: 10,
    weakGroupMaxAccounts: 20,
    paymentStrongMinAccounts: 3,
    timingPercent: 0.1,
  },
};

/** 배포된 규칙 판. 모르는 이름이면 던진다. 이름만 다른 같은 계산이 새 규칙으로 남지 않게 한다 */
export function ruleSetOf(version: string): RuleSet {
  const thresholds = Object.hasOwn(RULE_SETS, version) ? RULE_SETS[version] : undefined;
  if (!thresholds) throw new Error(`후보: 배포되지 않은 규칙 판이다(${version})`);
  return { version, thresholds };
}

/** 지금 판의 값 일부를 바꾼 판. 규칙 돌려 보기만 쓰고 저장하지 않는다 */
export function withThresholds(base: RuleSet, changes: Partial<RuleThresholds>): RuleSet {
  for (const [name, value] of Object.entries(changes)) {
    if (!Object.hasOwn(base.thresholds, name)) throw new Error(`후보: 모르는 기준값이다(${name})`);
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`후보: 기준값 ${name}은 0보다 큰 수여야 한다`);
  }
  return { version: base.version, thresholds: { ...base.thresholds, ...changes } };
}
