// 고정한 차트(docs/features/analytics.md §8.6.9, ADR-0669 결정 11). 계산하는 방법과 그림만 남기고, 열 때마다 그 회차의 값으로 다시 셈한다. AI를 부르지 않는다.
import { randomUUID } from 'node:crypto';
import { AssistantStoreError, type AnalyticsReader, type EventDirectory, type EventFacts, type PinStore } from '../domain/ports.js';
import { PINS_MAX, type Pin, type Provenance } from '../domain/question.js';
import type { ResultTable } from '../domain/result-table.js';
import { blockFor, isDrawable, type Block, type Template } from '../domain/templates.js';
import type { Actor } from './access.js';
import { metricProvenance, sqlProvenance, tierTotalsOf } from './answer-question.js';
import { readMetrics } from './metric-table.js';
import { notFound, pinLimit, storeUnavailable } from './problems.js';
import type { Questions } from './questions.js';
import { SqlRunner } from './run-sql.js';

export type PinState = 'READY' | 'NAME_NOT_IN_EVENT' | 'CANNOT_DRAW';

export interface PinView {
  readonly pin: Pin;
  readonly state: PinState;
  readonly missingName: string | null;
  readonly drawing: { readonly provenance: Provenance; readonly block: Block; readonly table: ResultTable } | null;
}

export interface PinsDeps {
  readonly questions: Pick<Questions, 'answered'>;
  readonly pins: PinStore;
  readonly reader: AnalyticsReader;
  readonly events: EventDirectory;
  readonly onStoreError: (code: number | null) => void;
  readonly now: () => number;
}

const cannotDraw = (pin: Pin, missingName: string | null = null): PinView => ({ pin, state: missingName === null ? 'CANNOT_DRAW' : 'NAME_NOT_IN_EVENT', missingName, drawing: null });

export class Pins {
  readonly #sql: SqlRunner;

  constructor(private readonly d: PinsDeps) {
    this.#sql = new SqlRunner(d.reader, d.onStoreError);
  }

  list(actor: Actor): Promise<readonly Pin[]> {
    return this.d.pins.list(actor.accountId);
  }

  async create(actor: Actor, input: { questionId: string; template: Template }): Promise<Pin> {
    const { answer, calculation } = await this.d.questions.answered(actor, input.questionId);
    const block = [...answer.blocks, ...answer.alternatives].find((b) => b.template === input.template);
    // 합계가 어긋난 답의 표는 정한 지표의 값이고 저장한 계산은 AI의 SQL이라, 고정하면 숨긴 숫자가 다시 나온다
    if (!block || answer.provenance.tierTotals === 'DIFFERENT') throw notFound();
    const pin: Pin = {
      pinId: randomUUID(),
      ownerId: actor.accountId,
      title: block.title,
      calculation,
      // 짚을 점은 이 회차를 보고 쓴 글이다
      block: { ...block, points: [] },
      needsCheck: answer.provenance.needsCheck,
      createdAtMs: this.d.now(),
    };
    if ((await this.d.pins.list(actor.accountId)).length >= PINS_MAX) throw pinLimit();
    await this.d.pins.create(pin);
    return pin;
  }

  async delete(actor: Actor, pinId: string): Promise<void> {
    if (!(await this.d.pins.delete(pinId, actor.accountId))) throw notFound();
  }

  async view(actor: Actor, pinId: string, eventId: string): Promise<PinView> {
    const pin = await this.d.pins.get(pinId);
    if (!pin || pin.ownerId !== actor.accountId) throw notFound();
    try {
      const events = await this.#events(pin, eventId);
      return events ? await this.#draw(pin, events) : cannotDraw(pin);
    } catch (error) {
      if (!(error instanceof AssistantStoreError)) throw error;
      this.d.onStoreError(error.code);
      throw storeUnavailable();
    }
  }

  /** 다른 공연과 견준 차트는 그 회차에서 다시 볼 수 없다. 앞 회차와 견준 것은 그 회차의 앞 회차를 찾는다 */
  async #events({ calculation: { compare } }: Pin, eventId: string): Promise<readonly EventFacts[] | undefined> {
    if (compare === 'words') return undefined;
    const previous = compare === 'previous' ? await this.d.events.previousOf(eventId) : undefined;
    if (compare === 'previous' && previous === undefined) return undefined;
    const ids = [eventId, ...(previous ? [previous] : [])];
    const facts = await this.d.events.facts(ids);
    return facts.length === ids.length ? facts : undefined;
  }

  async #draw(pin: Pin, events: readonly EventFacts[]): Promise<PinView> {
    const { calculation } = pin;
    if (calculation.kind === 'METRIC') {
      const table = await readMetrics(this.d.reader, { metrics: calculation.metrics, eventIds: events.map((e) => e.eventId), withBaseline: calculation.compare === 'same_size' });
      return ready(pin, table, metricProvenance(calculation.metrics, calculation.compare, events).provenance);
    }
    const run = await this.#sql.run({ sql: calculation.sql, columns: calculation.columns, events });
    if (run.kind === 'MISTAKE' && run.mistake.code === 'NAME_NOT_FOUND') return cannotDraw(pin, run.mistake.name ?? '');
    if (run.kind !== 'DONE') return cannotDraw(pin);
    const tierTotals = await tierTotalsOf(this.d.reader, run.analysis, run.table, events);
    if (tierTotals === 'DIFFERENT') return cannotDraw(pin);
    return ready(pin, run.table, sqlProvenance({ restated: calculation.restated, analysis: run.analysis, tierTotals, events, needsCheck: pin.needsCheck }));
  }
}

function ready(pin: Pin, table: ResultTable, provenance: Provenance): PinView {
  if (table.rows.length === 0) return { pin, state: 'READY', missingName: null, drawing: { provenance, block: pin.block, table } };
  const block = isDrawable(pin.block, table) ? pin.block : blockFor('table', table);
  return block ? { pin, state: 'READY', missingName: null, drawing: { provenance, block, table } } : cannotDraw(pin);
}
