// 시험용 작업 스레드: 첫 답은 맞고 두 번째 조각을 세다 죽는다(한 조각만 잃은 경우). test/root-calculator.test.ts가 쓴다
import { realThreadWith } from './real-thread-with.mjs';

await realThreadWith((digest, n) => (n === 0 ? digest : process.exit(1)));
