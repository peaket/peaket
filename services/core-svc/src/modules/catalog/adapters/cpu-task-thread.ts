// 계산 하나를 하고 끝나는 작업 스레드(ADR-0622). cpu-tasks.ts가 띄운다.
import { parentPort } from 'node:worker_threads';
import { buffersOf, type CpuTask, runCpuTask } from './cpu-task-run.js';

parentPort?.once('message', (task: CpuTask) => {
  const reply = runCpuTask(task);
  parentPort!.postMessage(reply, buffersOf(reply));
});
