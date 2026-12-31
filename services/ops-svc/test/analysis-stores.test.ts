// 메모리 저장소가 PostgreSQL 판과 같은 계약을 지키는지(test/analysis-stores-contract.ts)
import { describe } from 'vitest';
import { MemoryQuestionStore, MemorySettingsStore } from '../src/modules/analysis-assistant/adapters/memory-stores.js';
import { analysisStoresContract } from './analysis-stores-contract.js';

const auditLog = { append: async () => undefined };

describe('질문과 설정의 저장소(메모리)', () => {
  const questions = new MemoryQuestionStore(auditLog);
  analysisStoresContract({ questions: () => questions, settings: () => new MemorySettingsStore(auditLog) });
});
