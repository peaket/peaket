// 예매 제한 소명과 부정 예매 소명의 결정을 팬의 소명 기록에 돌려준다(ADR-0625, transfer-refund §7.1).
// 결정이 나는 곳(승인 업무, 사건)은 이 일을 모른다. 이 작업이 소명마다 기다리는 결정을 읽어 보고, 났으면 CS 건을 닫고 core-svc에 보낸다.
// 보내다 멈춰도 다음 바퀴가 이어서 보낸다.
import type { AppealVerdict, AppealResultStore, UnreportedAppeal } from '../../cases/index.js';
import type { AbuseCasePort, BookingRestrictionApprovalStore } from '../domain/abuse-restriction.js';
import { caseAppealsOf, type CaseAppeal } from '../domain/case-appeals.js';
import type { AppealRecordsPort, InvestigationStore } from '../domain/ports.js';

const BATCH = 500;
/** 팬에게 보이는 사유의 길이 상한(openapi Appeal.resultNote) */
const NOTE_MAX = 1_000;
/** 접수가 끝까지 되지 않아 남은 링크는 이만큼 기다린 뒤 더 보지 않는다 [가정] */
const ABANDON_AFTER_MS = 86_400_000;
const CASE_NOTE = '사건에서 판단이 끝났음(시스템이 닫음)';

export interface AppealResultsDeps {
  readonly appeals: AppealResultStore;
  readonly approvals: Pick<BookingRestrictionApprovalStore, 'get'>;
  readonly cases: Pick<InvestigationStore, 'getCase'>;
  readonly csCases: Pick<AbuseCasePort, 'findOpen' | 'resolveAsSystem'>;
  readonly records: AppealRecordsPort;
  readonly log?: { warn(obj: object, msg: string): void };
}

type Found = { kind: 'decided'; outcome: AppealVerdict } | { kind: 'waiting' } | { kind: 'missing' };

export class AppealResults {
  constructor(private readonly d: AppealResultsDeps) {}

  async run(nowMs: number): Promise<{ reported: number; failed: number }> {
    let reported = 0;
    let failed = 0;
    // 같은 사건의 소명이 여럿이면 사건은 한 번만 읽는다
    const byCase = new Map<string, Promise<readonly CaseAppeal[]>>();
    for (const a of await this.d.appeals.unreportedAppeals(BATCH)) {
      try {
        if (await this.#report(a, nowMs, byCase)) reported += 1;
      } catch (err) {
        failed += 1;
        this.d.log?.warn({ event: 'appeal-result-report-failed', appealId: a.appealId, err: err instanceof Error ? err.name : 'unknown' }, '소명 결과를 돌려주지 못했다(다음 바퀴가 다시 한다)');
      }
    }
    return { reported, failed };
  }

  async #report(a: UnreportedAppeal, nowMs: number, byCase: Map<string, Promise<readonly CaseAppeal[]>>): Promise<boolean> {
    const isAbandoned = nowMs - a.createdAtMs >= ABANDON_AFTER_MS;
    let outcome = a.outcome;
    if (!outcome) {
      const found = await this.#find(a, byCase);
      if (found.kind === 'waiting') return false;
      if (found.kind === 'missing') {
        if (isAbandoned) await this.d.appeals.closeAppealReport(a.appealId, nowMs);
        return false;
      }
      outcome = found.outcome;
      await this.d.appeals.recordAppealVerdict(a.appealId, outcome);
    }
    const open = await this.d.csCases.findOpen('APPEAL', a.appealId);
    if (open) await this.d.csCases.resolveAsSystem(open.caseId, CASE_NOTE, nowMs);
    // 소명을 저장하기 전에 결정이 먼저 났을 수 있어 없다고 해도 하루는 다시 보낸다
    if (!(await this.d.records.record(a.appealId, outcome)) && !isAbandoned) return false;
    await this.d.appeals.closeAppealReport(a.appealId, nowMs);
    return true;
  }

  async #find(a: UnreportedAppeal, byCase: Map<string, Promise<readonly CaseAppeal[]>>): Promise<Found> {
    if (a.source.kind === 'RESTRICTION_APPROVAL') {
      const r = await this.d.approvals.get(a.source.ref);
      if (!r) return { kind: 'missing' };
      if (r.status === 'DONE') return { kind: 'decided', outcome: { result: 'LIFTED', note: null, decidedAtMs: r.updatedAtMs } };
      if (r.status === 'REJECTED') return { kind: 'decided', outcome: { result: 'KEPT', note: noteOf(r.closeReason), decidedAtMs: r.updatedAtMs } };
      return { kind: 'waiting' };
    }
    const { ref } = a.source;
    let appeals = byCase.get(ref);
    if (!appeals) {
      appeals = this.d.cases.getCase(ref).then((c) => (c ? caseAppealsOf(c) : []));
      byCase.set(ref, appeals);
    }
    const found = (await appeals).find((x) => x.appealId === a.appealId);
    if (!found) return { kind: 'missing' };
    return found.outcome ? { kind: 'decided', outcome: { ...found.outcome, note: noteOf(found.outcome.note) } } : { kind: 'waiting' };
  }
}

const noteOf = (text: string | null): string | null => (text ? [...text].slice(0, NOTE_MAX).join('') : null);
