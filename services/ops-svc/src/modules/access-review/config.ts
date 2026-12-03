// 접속기록 점검 설정을 환경 값에서 읽는다(ADR-0405 결정 1·2·5).
// - PEAKET_ACCESS_REVIEW_WORK_SCHEDULE: 근무 일정 JSON(비면 OFF_HOURS를 돌리지 않는다)
// - PEAKET_OPS_ALLOWED_IPS: 허용 IP CIDR 목록, gw-ops와 같은 이름·값(비면 OUTSIDE_IP를 돌리지 않는다)
// - PEAKET_ACCESS_REVIEW_RUNNER: cronjob이면 앱 안 하루 타이머를 켜지 않는다(배포 CronJob이 돈다). 그 밖은 앱 안 타이머
import type { PolicyRule } from './domain/detect.js';
import { parseAllowedNetworks, parseWorkSchedule, type AllowedNetworks, type WorkSchedule } from './domain/policy.js';

export interface AccessReviewPolicy {
  readonly schedule: WorkSchedule | null;
  readonly networks: AllowedNetworks | null;
}

/** 틀린 설정은 RangeError(오류 글에 값을 싣지 않는다) */
export function accessReviewPolicyFromEnv(env: Readonly<Record<string, string | undefined>>): AccessReviewPolicy {
  return { schedule: parseWorkSchedule(env.PEAKET_ACCESS_REVIEW_WORK_SCHEDULE), networks: parseAllowedNetworks(env.PEAKET_OPS_ALLOWED_IPS) };
}

/** 설정이 없어 돌리지 않을 규칙 */
export function unconfiguredRules(p: AccessReviewPolicy | undefined): PolicyRule[] {
  const out: PolicyRule[] = [];
  if (!p?.schedule) out.push('OFF_HOURS');
  if (!p?.networks) out.push('OUTSIDE_IP');
  return out;
}

export function accessReviewRunnerFromEnv(env: Readonly<Record<string, string | undefined>>): 'CRONJOB' | 'IN_PROCESS' {
  return env.PEAKET_ACCESS_REVIEW_RUNNER?.trim().toLowerCase() === 'cronjob' ? 'CRONJOB' : 'IN_PROCESS';
}
