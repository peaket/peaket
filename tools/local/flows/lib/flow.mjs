// 흐름 스크립트의 뼈대: 인자 읽기 → 단계 실행(걸린 시간 표시) → 뒷정리 → 표 출력과 끝 코드.
import { basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseFlowArgs } from './args.mjs';
import { Results } from './results.mjs';
import { openStage } from './stage.mjs';

/**
 * 스크립트로 바로 실행했을 때만 흐름을 돌린다. 끝 코드는 모두 통과 0, 실패나 중단 1, 인자 오류 2다.
 * 단계 하나가 던지면 그 단계를 실패로 적고 뒤 단계는 돌리지 않는다(뒤 단계가 앞 결과를 쓴다).
 * @param {string} moduleUrl import.meta.url
 * @param {{ usage?: string, options?: Record<string, 'value' | 'flag'>, flow: (o: {
 *   stage: ReturnType<typeof openStage>, results: Results, values: Record<string, string | true>,
 *   step: <T>(name: string, run: () => Promise<T>) => Promise<T>, cleanup: (run: () => Promise<unknown>) => void }) => Promise<void> }} o
 */
export async function runFlow(moduleUrl, { usage = '[--server-root <폴더>]', options = {}, flow }) {
  if (!process.argv[1] || pathToFileURL(process.argv[1]).href !== moduleUrl) return;
  const args = parseFlowArgs(process.argv.slice(2), options);
  if (!args.ok) {
    console.error(`${args.message}\n쓰는 법: node tools/local/flows/${basename(fileURLToPath(moduleUrl))} ${usage}`);
    process.exitCode = 2;
    return;
  }

  const results = new Results();
  const cleanups = [];
  const step = async (name, run) => {
    const startedAt = Date.now();
    console.log(`\n[${name}]`);
    try {
      return await run();
    } catch (e) {
      results.check(name, false, e instanceof Error ? e.message : String(e));
      throw e;
    } finally {
      console.log(`  ${((Date.now() - startedAt) / 1_000).toFixed(1)}초`);
    }
  };

  try {
    await flow({ stage: openStage(args.serverRoot), results, values: args.values, step, cleanup: (run) => cleanups.push(run) });
  } catch (e) {
    // 단계 안의 실패는 step이 이미 적었다
    if (!results.rows.some((r) => r.state === 'fail')) results.check('흐름', false, e instanceof Error ? e.message : String(e));
  }
  for (const run of cleanups.reverse()) await run().catch((e) => console.warn(`  뒷정리 실패: ${e.message}`));
  results.print();
  process.exitCode = results.exitCode;
}
