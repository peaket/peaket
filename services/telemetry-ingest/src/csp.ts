// /_t/csp 처리(계획 docs/review/plans/F-01-12-local.md §4·§6, ADR-0439).
// Reporting API 배열(application/reports+json)과 옛 Safari·Chrome 객체(application/csp-report)를 받아
// csp_violation_total{app,directive}만 센다. 주소·문서 주소·차단 주소·표본은 라벨과 로그에 쓰지 않는다.
import type { TelemetryMetrics } from './metrics.js';

export const CSP_MEDIA = {
  reports: 'application/reports+json',
  legacy: 'application/csp-report',
} as const;

/**
 * 라벨로 쓸 수 있는 아는 지시어. 모르는 값은 other로 모은다(계획 §6 'CSP 지시어').
 * 지시어를 그대로 라벨로 쓰면 오타·새 지시어마다 시계열이 늘어나므로, 정해진 이름만 받는다.
 */
export const KNOWN_CSP_DIRECTIVES = new Set([
  'base-uri',
  'child-src',
  'connect-src',
  'default-src',
  'font-src',
  'form-action',
  'frame-ancestors',
  'frame-src',
  'img-src',
  'manifest-src',
  'media-src',
  'navigate-to',
  'object-src',
  'prefetch-src',
  'report-to',
  'report-uri',
  'require-trusted-types-for',
  'sandbox',
  'script-src',
  'script-src-attr',
  'script-src-elem',
  'style-src',
  'style-src-attr',
  'style-src-elem',
  'trusted-types',
  'upgrade-insecure-requests',
  'worker-src',
]);

/** 지시어 글에서 라벨 값을 고른다. `style-src 'self'` 같은 옛 꼴은 첫 낱말만 쓴다 */
export function directiveLabel(value: unknown): string {
  if (typeof value !== 'string') return 'other';
  const name = value.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? '';
  return KNOWN_CSP_DIRECTIVES.has(name) ? name : 'other';
}

interface CspReport {
  type?: unknown;
  body?: Record<string, unknown>;
  'csp-report'?: Record<string, unknown>;
}

/** 보고 배열/객체를 검사하고 위반 수만큼 지표를 더한다. 형식이 틀리면 undefined, 맞으면 지표를 더한 보고 수를 돌려준다 */
export function ingestCsp(text: string, media: string, app: string, metrics: TelemetryMetrics): number | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  const bodies: Record<string, unknown>[] = [];
  if (media === CSP_MEDIA.reports) {
    if (!Array.isArray(raw)) return undefined;
    for (const item of raw) {
      if (!item || typeof item !== 'object') return undefined;
      const report = item as CspReport;
      // 보고 배열에는 다른 종류(deprecation 등)가 섞일 수 있다. CSP가 아닌 보고는 세지 않고 건너뛴다.
      if (report.type !== 'csp-violation') continue;
      if (!report.body || typeof report.body !== 'object') return undefined;
      bodies.push(report.body);
    }
  } else {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const legacy = (raw as CspReport)['csp-report'];
    if (!legacy || typeof legacy !== 'object') return undefined;
    bodies.push(legacy);
  }

  for (const body of bodies) {
    // 새 Reporting API는 effectiveDirective, 옛 꼴은 'effective-directive'·'violated-directive'를 쓴다.
    const directive = body.effectiveDirective ?? body['effective-directive'] ?? body.violatedDirective ?? body['violated-directive'];
    metrics.csp(app, directiveLabel(directive));
  }
  return bodies.length;
}
