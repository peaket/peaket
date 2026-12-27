// ThreadCpuTasks 시험용 작업 스레드(ADR-0622). 받은 글이 시키는 대로 굴어 실패 갈래를 일으킨다.
import { parentPort } from 'node:worker_threads';

const port = /** @type {import('node:worker_threads').MessagePort} */ (parentPort);
port.once('message', ({ bytes }) => {
  const order = Buffer.from(bytes).toString('utf8');
  if (order === 'hang') for (;;);
  if (order === 'throw') throw new Error('받은 자료의 글');
  if (order === 'quit') process.exit(0);
  if (order === 'fill') for (const held = []; ; ) held.push(new Array(10_000).fill(held.length));
  const answer = () => port.postMessage({ kind: 'invalid' });
  if (order.startsWith('wait:')) setTimeout(answer, Number(order.slice(5)));
  else answer();
});
