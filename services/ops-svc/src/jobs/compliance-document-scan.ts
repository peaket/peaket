// 검사 대기인 법정 원본을 다시 보는 정비 작업(1분 [가정], ADR-0579). 저장소의 검사기는 파일을 올린 뒤에 태그를 붙이므로 결과를 나중에 읽는다.
// 모든 파드가 앱 안 타이머로 돈다. 결과 저장은 PENDING일 때만 바뀌어 두 파드가 함께 봐도 한 번만 적힌다.
// 로그에는 건수와 오류 이름만 싣는다(문서 ID·파일 이름 없음).
import type { PlatformLogger } from '@peaket/platform';
import type { ComplianceDocuments } from '../modules/compliance/index.js';

export const COMPLIANCE_SCAN_INTERVAL_MS = 60_000;

export class ComplianceDocumentScanJob {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;

  constructor(
    private readonly documents: Pick<ComplianceDocuments, 'scanPending'>,
    private readonly logger: PlatformLogger,
    private readonly o: { readonly intervalMs?: number } = {},
  ) {}

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce(), this.o.intervalMs ?? COMPLIANCE_SCAN_INTERVAL_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async runOnce(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const r = await this.documents.scanPending();
      if (r.failed > 0) this.logger.warn({ event: 'compliance-document-scan-failed', ...r }, '검사 결과를 읽지 못한 법정 원본이 검사 대기에 남았다(다음 바퀴에 다시)');
    } catch (err) {
      this.logger.warn({ event: 'compliance-document-scan-tick-failed', err: err instanceof Error ? err.name : 'unknown' }, '법정 원본 검사 한 바퀴가 실패했다(다음 바퀴에 다시)');
    } finally {
      this.#running = false;
    }
  }
}
