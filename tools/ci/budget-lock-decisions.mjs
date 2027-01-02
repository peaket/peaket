// 28일 오류 예산 잠금에 사람이 더하는 결정 둘을 읽고 판정한다(deploy/freeze/promotion-decisions.yaml, docs/devops.md §8.2, ADR-0726 결정 6).
// freeze-gate.mjs가 부른다. 내용이 하나라도 틀리면 읽지 못한 것으로 보고 승격을 막는다.
import { parse } from 'yaml';

export const BUDGET_LOCK_FILE = 'deploy/freeze/promotion-decisions.yaml';
const HOUR_MS = 60 * 60_000;
/** 연장 한 번의 가장 긴 기간 [가정] */
export const MAX_EXTENSION_MS = 14 * 24 * HOUR_MS;
/** 안정성을 고치는 이미지의 허락이 살아 있는 가장 긴 기간 [가정] */
export const MAX_FIX_MS = 72 * HOUR_MS;

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isSpan = (from, to, maxMs) => {
  const ms = Date.parse(to) - Date.parse(from);
  return isText(from) && isText(to) && ms > 0 && ms <= maxMs;
};
const isExtension = (e) => isText(e?.id) && isText(e.decidedBy) && isText(e.reason) && isSpan(e.decidedAt, e.until, MAX_EXTENSION_MS);
const isFix = (f) =>
  isText(f?.id) &&
  /^[a-z][a-z0-9-]*$/.test(f.service ?? '') &&
  /^sha256:[0-9a-f]{64}$/.test(f.digest ?? '') &&
  /^INC-\d+$/.test(f.incident ?? '') &&
  isText(f.reason) &&
  isText(f.requestedBy) &&
  isText(f.approvedBy) &&
  f.requestedBy.trim().toLowerCase() !== f.approvedBy.trim().toLowerCase() &&
  isSpan(f.approvedAt, f.expiresAt, MAX_FIX_MS);

/**
 * 파일이 없으면 결정이 없는 것이다. 내용이 틀리면 null이다.
 * @param {string | undefined} text
 */
export function parseBudgetLockDecisions(text) {
  if (text === undefined) return { extensions: [], stabilityFixes: [] };
  let doc;
  try {
    // 시각을 날짜 값으로 바꾸지 않고 적힌 글 그대로 읽는다
    doc = parse(text, { schema: 'core' });
  } catch {
    return null;
  }
  const { extensions, stabilityFixes } = doc ?? {};
  if (!Array.isArray(extensions) || !Array.isArray(stabilityFixes)) return null;
  return extensions.every(isExtension) && stabilityFixes.every(isFix) ? { extensions, stabilityFixes } : null;
}

const isLive = (from, to, nowMs) => Date.parse(from) <= nowMs && nowMs < Date.parse(to);

/** 지금 걸린 연장 */
export const liveExtensions = (decisions, nowMs) => decisions.extensions.filter((e) => isLive(e.decidedAt, e.until, nowMs));

/** 그 서비스의 그 이미지를 허락한 결정 */
export const fixFor = (decisions, { service, digest }, nowMs) =>
  decisions.stabilityFixes.find((f) => f.service === service && f.digest === digest && isLive(f.approvedAt, f.expiresAt, nowMs));
