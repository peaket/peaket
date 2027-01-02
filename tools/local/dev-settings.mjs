// 호스트 개발 스택(dev-stack.mjs)이 서비스에 더 주는 로컬 설정. 없으면 그 화면이 503·'받지 못함'이 되던 것들이다(ADR-0728).
// 순수 함수만 둔다(시험이 바로 부른다). 열쇠는 로컬 비밀에서 만들어, 서버를 다시 켜도 앞서 잠그거나 서명한 것을 연다.
import { hkdfSync } from 'node:crypto';
import { join } from 'node:path';
import { LOCAL_WAF_IP_SETS } from './local-edge.mjs';

/** 쓸 곳마다 다른 32바이트 열쇠(base64) */
export const localKey = (seed, purpose) => Buffer.from(hkdfSync('sha256', seed, '', `peaket-local:${purpose}`, 32)).toString('base64');

/** 흉내 서버만 부르는 AWS 자격. 실제 자격을 쓰지 않게 꼭 함께 준다 */
const LOCAL_AWS = Object.freeze({ AWS_REGION: 'ap-northeast-2', AWS_ACCESS_KEY_ID: 'local', AWS_SECRET_ACCESS_KEY: 'local', AWS_EC2_METADATA_DISABLED: 'true' });
const BUCKETS = Object.freeze({ compliance: 'peaket-local-compliance', evidence: 'peaket-local-evidence', quarantine: 'peaket-local-quarantine' });
/** 올린 파일을 검사하는 버킷. 법정 원본과 외부 게시물 캡처는 검사를 지나야 내려받을 수 있다 */
export const SCANNED_BUCKETS = Object.freeze([BUCKETS.compliance, BUCKETS.quarantine]);

/** 법정 원본·제출 파일과 부정 거래 증거를 이 PC의 파일 저장소 대역에 둔다 */
export function fileStorageEnv(s3Url) {
  return {
    ...LOCAL_AWS,
    PEAKET_COMPLIANCE_BUCKET: BUCKETS.compliance,
    PEAKET_COMPLIANCE_S3_ENDPOINT: s3Url,
    PEAKET_COMPLIANCE_SCANNER: 's3-tag',
    PEAKET_EVIDENCE_BUCKET: BUCKETS.evidence,
    PEAKET_EVIDENCE_QUARANTINE_BUCKET: BUCKETS.quarantine,
    PEAKET_EVIDENCE_KMS_KEY_ID: 'local-evidence-key',
    PEAKET_EVIDENCE_S3_ENDPOINT: s3Url,
    PEAKET_EVIDENCE_SCANNER: 's3-tag',
  };
}

/** 대역 차단(명령 4)이 만료됐는지 확인할 차단 목록. 목록은 엣지 대역의 메모리에 있다 */
export const blockListEnv = (edgeUrl) => ({
  ...LOCAL_AWS,
  PEAKET_WAF_IPSET_V4: `${LOCAL_WAF_IP_SETS.IPV4}|${LOCAL_WAF_IP_SETS.IPV4}`,
  PEAKET_WAF_IPSET_V6: `${LOCAL_WAF_IP_SETS.IPV6}|${LOCAL_WAF_IP_SETS.IPV6}`,
  PEAKET_WAF_ENDPOINT: edgeUrl,
});

/** 감사 사슬의 열쇠와 앵커, 파기 기록 사본. 열쇠가 켤 때마다 바뀌면 앞의 기록을 검증하지 못한다 */
export function auditEnv({ seed, dir }) {
  return {
    PEAKET_AUDIT_CHAIN_LOCAL_KEY: localKey(seed, 'audit-chain'),
    PEAKET_AUDIT_ANCHOR_DIR: join(dir, 'audit-anchors'),
    PEAKET_ERASURE_COPY_DIR: join(dir, 'erasure-copies'),
  };
}

/** '새로 생긴 오류'를 읽는 곳(local-errors.mjs) */
export const errorsEnv = (url) => ({ PEAKET_SENTRY_API_URL: url, PEAKET_SENTRY_API_TOKEN: 'local', PEAKET_SENTRY_ORG: 'peaket-local' });

/**
 * 봇 판정 규칙. 데모의 합성 값을 그대로 쓰되 기기 신호만 느슨하게 둔다.
 * 로컬에서는 한 사람이 한 브라우저로 여러 팬 계정에 로그인한다. 데모 값이면 세 번째 계정부터 추가 검증으로 간다.
 */
export function localTrustRules(rules) {
  return { ...rules, params: { ...rules.params, device: { ...rules.params.device, accountsFrom: 50, accountsAt: 100, sharedFrom: 50, sharedAt: 100, failuresFrom: 5, failuresAt: 20, newDevicesPerDay: 50 } } };
}

/** core-svc의 로컬 시험용 웹 푸시 공개키(services/core-svc notify/adapters/config.ts). 화면에 없으면 브라우저 알림을 켤 수 없다 */
export const LOCAL_VAPID_PUBLIC_KEY = 'BPRK55IiAXYr6CC6I2ZUWyTZHxynq9qTIcpa74BEWw1K3HrMx_LNzk5VudZTbzxH3KArrpOSG5RZ6nhphlvXgpI';

/** 2026~2027년 공휴일(대체 공휴일 포함) [가정]. 처리 기한과 지급일을 셀 때 쓴다. 로컬 시험용이라 뒤에 정해진 임시 공휴일은 없다 */
export const LOCAL_HOLIDAYS = Object.freeze([
  '2026-01-01', '2026-02-16', '2026-02-17', '2026-02-18', '2026-03-01', '2026-03-02', '2026-05-05', '2026-05-24', '2026-05-25', '2026-06-03', '2026-06-06',
  '2026-08-15', '2026-08-17', '2026-09-24', '2026-09-25', '2026-09-26', '2026-10-03', '2026-10-05', '2026-10-09', '2026-12-25',
  '2027-01-01', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-03-01', '2027-05-05', '2027-05-13', '2027-06-06',
  '2027-08-15', '2027-08-16', '2027-09-14', '2027-09-15', '2027-09-16', '2027-10-03', '2027-10-04', '2027-10-09', '2027-10-11', '2027-12-25', '2027-12-27',
]);
