// 시험용 작업 스레드: 모든 답이 31바이트다. test/root-calculator.test.ts가 쓴다
import { realThreadWith } from './real-thread-with.mjs';

await realThreadWith((digest) => Uint8Array.from(digest.subarray(0, 31)));
