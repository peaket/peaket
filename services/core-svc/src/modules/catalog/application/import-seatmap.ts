// 유스케이스: 좌석맵 가져오기(openapi createPartnerProductionSeatmapImport, ADR-0257 결정 8, docs/features/seat-hold.md §10, BUILD_ORDER HOT-210).
// 차례(먼저 걸린 것으로 답한다): 소속 확인(404) → X-Requested-With(400, 받는 층) → 파일 10MB(413, 작업을 부르지 않는다) → multipart 칸(400)
// → 압축 파일(413) → seatmap-worker 해석(데드라인 10초, 답이 없으면 503) → REJECTED면 422 → PARSED면 다시 보기 → 200.
// 원본 파일은 어디에도 저장하지 않는다(seat-hold ASVS 5.3.1). 기록에는 형식·크기·좌석·구역 수·결과 코드만 싣고 파트너 글자는 넣지 않는다(16.1.1·16.4.1).
import type { SeatMapWarning } from '@peaket/validation/seatmap-checks';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger, ProblemError, RequestValidationError } from '@peaket/platform';
import { CPU_TASKS, CpuTaskBusy, CpuTaskFailed, type CpuTasks, type LayoutReview } from '../domain/cpu-tasks.js';
import { PARTNER_PRODUCTION_MEDIA, type PartnerProductionMedia, SEATMAP_PARSER, type SeatmapParser, SeatmapWorkerUnavailable } from '../domain/media-ports.js';
import { isCompressed, SEATMAP_FILE_MAX_BYTES, SEATMAP_MAX_ISSUES, type SeatmapFormat, type SeatmapIssue } from '../domain/seatmap-import.js';
import { cpuTaskBusy, featureOff, notFound, seatmapImportRejected, seatmapImportTooLarge, seatmapWorkerUnavailable } from './problems.js';
import { strictFields, type UploadForm } from './upload-form.js';

/** 등록 전 가져오기: 계정마다 분당 10번 [가정](ADR-0607 결정 7) */
const DRAFT_IMPORTS_PER_WINDOW = 10;
const DRAFT_IMPORT_WINDOW_MS = 60_000;
/** 횟수를 기억하는 계정 수. 넘으면 가장 오래 쓰지 않은 계정부터 잊는다 */
const DRAFT_IMPORT_ACCOUNTS = 1_000;

const FORMATS: readonly SeatmapFormat[] = ['SVG', 'JSON', 'CSV'];

export interface SeatMapImportResult {
  ok: boolean;
  /** 받은 쪽이 그대로 보내는 배치 JSON(ok일 때만) */
  layoutJson?: Uint8Array;
  errors: SeatmapIssue[];
  warnings: SeatMapWarning[];
}

export interface Caller {
  tenantId: string;
  accountId: string;
}

@Injectable()
export class ImportSeatmap {
  readonly #draftImports = new Map<string, number[]>();

  constructor(
    @Inject(PARTNER_PRODUCTION_MEDIA) private readonly media: PartnerProductionMedia,
    @Inject(SEATMAP_PARSER) private readonly parser: SeatmapParser,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CPU_TASKS) private readonly cpu: CpuTasks,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  /** 그 테넌트의 공연이 아니면 없는 공연과 같은 404이고 실패한 인가 시도로 남긴다(seat-hold ASVS 16.3.2) */
  async authorize(productionId: string, who: Caller): Promise<void> {
    if (await this.media.owns(productionId, who.tenantId)) return;
    this.#warn({ kind: 'security', event: 'partner_production_denied', route: 'seatmap_import', productionId, tenantId: who.tenantId, accountId: who.accountId }, '소속이 아닌 공연의 좌석맵 가져오기를 막았다');
    throw notFound();
  }

  /** 등록하기 전 가져오기는 소유로 거를 수 없어 계정마다 횟수를 센다(ADR-0607 결정 7). 이 파드가 센 것만 본다 */
  allowDraft(who: Caller): void {
    const now = this.clock.now();
    const recent = (this.#draftImports.get(who.accountId) ?? []).filter((at) => at > now - DRAFT_IMPORT_WINDOW_MS);
    if (recent.length >= DRAFT_IMPORTS_PER_WINDOW) {
      throw new ProblemError({ type: 'server-busy', status: 429, title: '요청이 많아 잠시 처리하지 못했습니다', retryAfterSeconds: Math.ceil((recent[0]! + DRAFT_IMPORT_WINDOW_MS - now) / 1000) });
    }
    this.#draftImports.delete(who.accountId);
    this.#draftImports.set(who.accountId, [...recent, now]);
    if (this.#draftImports.size > DRAFT_IMPORT_ACCOUNTS) this.#draftImports.delete(this.#draftImports.keys().next().value!);
  }

  async run(q: { productionId: string | null; who: Caller; form: UploadForm }): Promise<SeatMapImportResult> {
    const base = { productionId: q.productionId ?? 'draft', accountId: q.who.accountId };
    if (this.parser.off) {
      this.#info({ ...base, result: 'off' });
      throw featureOff();
    }
    if (q.form.files.some((f) => f.size > SEATMAP_FILE_MAX_BYTES)) {
      this.#info({ ...base, result: 'too_large' });
      throw seatmapImportTooLarge();
    }
    const { file, values } = strictFields(q.form, ['format'], []);
    const format = values.get('format') as SeatmapFormat;
    if (!FORMATS.includes(format)) throw new RequestValidationError('format');
    const bytes = await file.bytes();
    const at = { ...base, format, bytes: bytes.length };
    if (isCompressed(bytes.subarray(0, 4))) {
      this.#info({ ...at, result: 'compressed' });
      throw seatmapImportTooLarge();
    }
    let parsed;
    try {
      parsed = await this.parser.parse(bytes, format);
    } catch (e) {
      if (!(e instanceof SeatmapWorkerUnavailable)) throw e;
      this.#info({ ...at, result: 'unavailable', code: e.grpcCode });
      throw seatmapWorkerUnavailable();
    }
    if (parsed.status === 'REJECTED') {
      const code = parsed.errors[0]?.code ?? 'REJECTED';
      if (code === 'DOCTYPE_PRESENT') this.#warn({ kind: 'security', event: 'seatmap_import_doctype', ...at }, 'DTD가 든 좌석맵 파일을 거절했다');
      if (code === 'ACTIVE_CONTENT') this.#warn({ kind: 'security', event: 'seatmap_import_active_content', ...at }, '실행될 수 있는 요소가 든 좌석맵 파일을 거절했다');
      this.#info({ ...at, result: 'rejected', code });
      throw seatmapImportRejected(code);
    }
    const svgWarnings: SeatMapWarning[] = parsed.ignored.length > 0 ? [{ code: 'SVG_IGNORED' as const, ignored: parsed.ignored }] : [];
    const review = await this.#review(parsed.layoutJson, at);
    if (review.kind === 'too-many') {
      this.#warn({ kind: 'security', event: 'seatmap_worker_result_invalid', ...at, code: review.code }, 'seatmap-worker의 배치가 개수 상한을 넘었다');
      this.#info({ ...at, result: 'rejected', code: review.code });
      throw seatmapImportRejected(review.code);
    }
    if (review.kind === 'invalid') {
      // 작업이 계약 모양이 아닌 배치를 돌려줬다(작업 결과가 바뀐 것으로 본다)
      this.#warn({ kind: 'security', event: 'seatmap_worker_result_invalid', ...at }, 'seatmap-worker의 배치가 계약 모양이 아니다');
      this.#info({ ...at, result: 'invalid', code: 'LAYOUT_INVALID' });
      return { ok: false, errors: [{ line: 0, field: 'layout', code: 'LAYOUT_INVALID' }], warnings: svgWarnings };
    }
    // 작업의 행 오류와 다시 보기 오류를 합쳐 1,000개까지 싣는다
    const errors = [...parsed.errors, ...review.errors].slice(0, SEATMAP_MAX_ISSUES);
    // 업무 경고는 행 오류와 별개다. 같은 검사기를 저장·에디터도 부른다(ADR-0264 결정 15)
    const warnings = [...svgWarnings, ...review.warnings];
    this.#info({ ...at, seats: review.seats, sections: review.sections, result: errors.length === 0 ? 'ok' : 'invalid', ...(errors[0] ? { code: errors[0].code } : {}), errorCount: errors.length, ignoredCount: parsed.ignored.length, warningCount: warnings.length });
    return errors.length === 0 ? { ok: true, layoutJson: review.layoutJson, errors, warnings } : { ok: false, errors, warnings };
  }

  /** 배치 다시 보기는 작업 스레드가 한다(ADR-0622) */
  async #review(layoutJson: Uint8Array, at: Record<string, unknown>): Promise<LayoutReview> {
    try {
      return await this.cpu.reviewLayout(layoutJson);
    } catch (e) {
      if (e instanceof CpuTaskBusy) {
        this.#info({ ...at, result: 'busy' });
        throw cpuTaskBusy();
      }
      if (!(e instanceof CpuTaskFailed)) throw e;
      this.#info({ ...at, result: 'unavailable', code: e.reason });
      throw seatmapWorkerUnavailable();
    }
  }

  #info(line: Record<string, unknown>): void {
    try {
      this.logger?.info({ event: 'seatmap_import', ...line }, '좌석맵 가져오기를 처리했다');
    } catch {
      // 기록 실패는 응답을 바꾸지 않는다
    }
  }

  #warn(line: Record<string, unknown>, msg: string): void {
    try {
      this.logger?.warn(line, msg);
    } catch {
      // 기록 실패는 응답을 바꾸지 않는다
    }
  }
}
