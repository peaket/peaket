// 시험용 작업 스레드: 첫 답은 맞고 두 번째 답부터 31바이트다. 조각이 스레드보다 많으면 맞는 답과 틀린 답이 섞인다. test/root-calculator.test.ts가 쓴다
import { realThreadWith } from './real-thread-with.mjs';

await realThreadWith((digest, n) => (n === 0 ? digest : Uint8Array.from(digest.subarray(0, 31))));
