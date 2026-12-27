// 시험용 작업 스레드: 일을 받지만 답하지 않고 계속 산다(멈춘 스레드 흉내). test/root-calculator.test.ts와 test/order-maker.test.ts가 쓴다
import { parentPort } from 'node:worker_threads';

parentPort?.on('message', () => {});
