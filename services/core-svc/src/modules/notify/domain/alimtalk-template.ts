// 알림톡 한 통에 쓸 카카오 템플릿 번호를 고르는 규칙(notify §4.12.4, ADR-0394, ADR-0660).
// 관제 장부(ops-svc)에서 사용 중으로 바꾼 버전이 먼저고, 서버 설정(PEAKET_SOLAPI_TEMPLATE_IDS)은 장부가 모르는 종류와 장부를 읽지 못할 때만 쓴다.

/** 내려온 템플릿을 진행 중 작업이 더 쓸 수 있는 시간 [가정](ADR-0391 결정 6). ops-svc가 내주는 기간과 같다 */
export const RETIRED_TEMPLATE_GRACE_MS = 24 * 60 * 60 * 1000;

export interface AlimtalkTemplateMapping {
  readonly kind: string;
  readonly locale: string;
  readonly version: number;
  readonly providerTemplateId: string;
  readonly status: 'ACTIVE' | 'RETIRED';
  readonly retiredAtMs: number | null;
}

export interface AlimtalkTemplateLedger {
  readonly items: readonly AlimtalkTemplateMapping[];
  /** 장부에서 한 번이라도 활성한 종류. 여기 있는데 쓸 템플릿이 없으면 사람이 멈춘 것이다 */
  readonly managed: readonly { readonly kind: string; readonly locale: string }[];
}

/** 관제 장부를 읽는다. 닿지 못하거나 답의 모양이 틀리면 던진다 */
export interface AlimtalkTemplateLedgerReader {
  read(): Promise<AlimtalkTemplateLedger>;
}

export interface AlimtalkTemplateRequest {
  readonly kind: string;
  readonly locale: string;
  /** 서버 설정에서 찾을 때만 쓰는 문안 버전(코드의 이메일 문안 버전, 예 v2) */
  readonly codeVersion?: string;
  /** 발송 작업을 만든 때. 그 뒤에 내려온 템플릿이면 그것으로 보낸다 */
  readonly queuedAtMs?: number;
}

export interface ChosenAlimtalkTemplate {
  readonly templateId: string;
  /** 장부에서 고른 버전(예 v3). 서버 설정에서 골랐으면 없다 */
  readonly version?: string;
}

/** 보낼 템플릿을 고른다. 쓸 것이 없으면 undefined이고 문자·이메일·웹 푸시로 간다 */
export interface AlimtalkTemplateChooser {
  choose(request: AlimtalkTemplateRequest): Promise<ChosenAlimtalkTemplate | undefined>;
}

export type LedgerChoice =
  | { readonly from: 'active' | 'retired'; readonly mapping: AlimtalkTemplateMapping }
  /** 장부가 맡은 종류인데 보낼 템플릿이 없다(긴급 중지, 제공자 정지, 폐기) */
  | { readonly from: 'stopped' }
  /** 장부에서 활성한 적이 없는 종류 */
  | { readonly from: 'unmanaged' };

/** 작업을 만든 때 사용 중이던 템플릿, 없으면 지금 사용 중인 템플릿을 고른다 */
export function chooseFromLedger(ledger: AlimtalkTemplateLedger, request: AlimtalkTemplateRequest, nowMs: number): LedgerChoice {
  const same = (m: { readonly kind: string; readonly locale: string }) => m.kind === request.kind && m.locale === request.locale;
  const own = ledger.items.filter(same);
  const { queuedAtMs } = request;
  if (queuedAtMs !== undefined) {
    // 작업을 만든 뒤 가장 먼저 내려온 것이 그때 사용 중이던 템플릿이다
    const [usedThen] = own
      .flatMap((m) => (m.status === 'RETIRED' && m.retiredAtMs !== null && m.retiredAtMs > queuedAtMs && m.retiredAtMs + RETIRED_TEMPLATE_GRACE_MS > nowMs ? [{ mapping: m, retiredAtMs: m.retiredAtMs }] : []))
      .sort((a, b) => a.retiredAtMs - b.retiredAtMs);
    if (usedThen) return { from: 'retired', mapping: usedThen.mapping };
  }
  const active = own.find((m) => m.status === 'ACTIVE');
  if (active) return { from: 'active', mapping: active };
  return { from: ledger.managed.some(same) ? 'stopped' : 'unmanaged' };
}

/** 서버 설정에서 템플릿 번호를 고른다. `{kind}:{locale}:{version}` → `{kind}:{locale}` → `{kind}` 차례다 */
export function solapiTemplateIdOf(templates: Readonly<Record<string, string>>, kind: string, locale?: string, version?: string): string | undefined {
  if (locale && version) {
    const exact = templates[`${kind}:${locale}:${version}`];
    if (exact) return exact;
  }
  if (locale) {
    const byLocale = templates[`${kind}:${locale}`];
    if (byLocale) return byLocale;
  }
  return templates[kind];
}
