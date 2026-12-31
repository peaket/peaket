// 물은 지 90일이 지난 질문과 대화를 지운다(ADR-0715, docs/data.md §6). 릴레이의 정비 역할(ops_maintenance)이 하루 한 번 돈다.
import { deleteInBatches, type Clock, type Database, type MaintenanceTask } from '@peaket/platform';
import { KEEP_DAYS } from '../../domain/question.js';
import { DrizzleQuestionStore } from './drizzle-questions.js';

const BATCH = 1_000;

export function analysisRetentionTask(database: Database, clock: Clock): MaintenanceTask {
  const store = new DrizzleQuestionStore(database);
  return {
    name: 'analysis-question-retention',
    when: 'daily',
    run: (signal) => deleteInBatches(clock, (limit) => store.purge(clock.now() - KEEP_DAYS * 86_400_000, limit), { batchSize: BATCH, ignoreWindow: true, ...(signal ? { signal } : {}) }),
  };
}
