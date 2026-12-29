// 알림톡 템플릿 고르기: 관제 장부를 60초 [가정] 캐시로 읽고, 장부가 답하지 못하는 때만 서버 설정을 쓴다(ADR-0394 결정 3·4, ADR-0660).
// 장부를 읽지 못하면 앞서 읽은 값으로 계속 보낸다. 한 번도 읽지 못했으면 서버 설정, 그것도 없으면 undefined(문자·이메일·웹 푸시)다.
import type { Clock } from '@peaket/platform';
import {
  chooseFromLedger,
  solapiTemplateIdOf,
  type AlimtalkTemplateChooser,
  type AlimtalkTemplateLedger,
  type AlimtalkTemplateLedgerReader,
  type AlimtalkTemplateRequest,
  type ChosenAlimtalkTemplate,
} from '../domain/alimtalk-template.js';
import type { NotifySignals } from '../domain/fan-notify-ports.js';

/** 읽은 장부를 다시 읽기까지 [가정]. 관제에서 바꾼 것이 늦어도 이 안에 새 발송에 쓰인다 */
export const TEMPLATE_LEDGER_FRESH_MS = 60_000;
/** 읽지 못했을 때 다시 읽기까지 [가정]. 발송마다 시간 초과를 기다리지 않게 한다 */
export const TEMPLATE_LEDGER_RETRY_MS = 10_000;

export interface AlimtalkTemplatesDeps {
  readonly ledger: AlimtalkTemplateLedgerReader;
  /** 서버 설정의 비상 기본값(PEAKET_SOLAPI_TEMPLATE_IDS) */
  readonly defaults: Readonly<Record<string, string>>;
  readonly clock: Pick<Clock, 'now' | 'monotonicMs'>;
  readonly signals?: Pick<NotifySignals, 'templateMappingMismatch'>;
  readonly log?: (line: Record<string, unknown>) => void;
}

export class AlimtalkTemplates implements AlimtalkTemplateChooser {
  #ledger: AlimtalkTemplateLedger | undefined;
  #readAgainAtMs = Number.NEGATIVE_INFINITY;
  #reading: Promise<void> | undefined;
  #unreadable = false;
  readonly #countedMismatches = new Set<string>();

  constructor(private readonly d: AlimtalkTemplatesDeps) {}

  async choose(request: AlimtalkTemplateRequest): Promise<ChosenAlimtalkTemplate | undefined> {
    const ledger = await this.#current();
    const fallbackId = solapiTemplateIdOf(this.d.defaults, request.kind, request.locale, request.codeVersion);
    const fallback = fallbackId === undefined ? undefined : { templateId: fallbackId };
    if (!ledger) return fallback;

    const choice = chooseFromLedger(ledger, request, this.d.clock.now());
    if (choice.from === 'unmanaged') return fallback;
    if (choice.from === 'stopped') {
      this.#countMismatch(request, 'stopped', undefined, fallbackId);
      return undefined;
    }
    const { providerTemplateId, version } = choice.mapping;
    if (choice.from === 'active') this.#countMismatch(request, 'different', providerTemplateId, fallbackId);
    return { templateId: providerTemplateId, version: `v${version}` };
  }

  /** 지금 쓸 장부. 한 번도 읽지 못했으면 undefined다 */
  async #current(): Promise<AlimtalkTemplateLedger | undefined> {
    if (this.d.clock.monotonicMs() >= this.#readAgainAtMs) {
      this.#reading ??= this.#read().finally(() => {
        this.#reading = undefined;
      });
      await this.#reading;
    }
    return this.#ledger;
  }

  async #read(): Promise<void> {
    try {
      this.#ledger = await this.d.ledger.read();
      this.#readAgainAtMs = this.d.clock.monotonicMs() + TEMPLATE_LEDGER_FRESH_MS;
      if (this.#unreadable) this.d.log?.({ level: 'info', kind: 'notify-template-ledger-recovered' });
      this.#unreadable = false;
    } catch (e) {
      this.#readAgainAtMs = this.d.clock.monotonicMs() + TEMPLATE_LEDGER_RETRY_MS;
      if (!this.#unreadable) {
        this.d.log?.({
          level: 'warn',
          kind: 'notify-template-ledger-unreadable',
          using: this.#ledger ? 'last-read' : 'server-config',
          error: e instanceof Error ? e.name : 'unknown',
        });
      }
      this.#unreadable = true;
    }
  }

  /** 장부와 서버 설정이 다르면 같은 짝을 한 번만 센다. 서버 설정에 그 종류가 없으면 다른 것이 아니다 */
  #countMismatch(request: AlimtalkTemplateRequest, reason: 'different' | 'stopped', ledgerId: string | undefined, configuredId: string | undefined): void {
    if (configuredId === undefined || configuredId === ledgerId) return;
    const key = [request.kind, request.locale, ledgerId ?? '', configuredId].join('|');
    if (this.#countedMismatches.has(key)) return;
    this.#countedMismatches.add(key);
    this.d.signals?.templateMappingMismatch?.({ kind: request.kind, locale: request.locale, reason });
  }
}
