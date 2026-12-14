// 오류 SDK를 늦게 싣는 시작 조각(FIX-sentry-lazy-2026-12-14, OPS-070, docs/frontend.md §5.8 '관측 라이브러리의 몫'·§5.16 '늦게 싣기', ADR-0457).
// - 첫 묶음에 들어도 되는 유일한 오류 코드다. `./sentry`·`@sentry/*`·`@peaket/platform`을 값으로 가져오지 않는다.
// - 문서의 load 사건 뒤에 앱의 시작 모듈(SDK가 든 늦은 덩어리)을 한 번 싣고, 그 사이 오류는 메모리에만 모은다.
// - 모은 값은 가림을 거치지 않은 원본이다. 저장소·콘솔·네트워크로 내보내지 않고 시작 모듈에만 넘긴다.

/** 먼저 난 것부터 남기는 대기열 상한 [가정](docs/frontend.md §5.16) */
export const ERROR_QUEUE_LIMIT = 20;

export type QueuedErrorEvent = ErrorEvent | PromiseRejectionEvent;

/** 듣기를 떼고 모은 것을 난 차례로 준다. 두 번째부터는 빈 목록이다 */
export type TakeQueuedErrors = () => readonly QueuedErrorEvent[];

/** 앱의 시작 모듈. SDK를 켠 다음 take를 불러야 비는 틈이 없다 */
export interface ErrorCollectorModule {
  start(take: TakeQueuedErrors): void;
}

/** 처리되지 않은 예외와 거절을 바로 듣기 시작하고, 문서 load 뒤 다음 작업에 load()를 한 번 부른다. 싣지 못하면 모은 것을 버린다 */
export function queueErrorsUntilLoaded(load: () => Promise<ErrorCollectorModule>, host: Window = window): void {
  const queue: QueuedErrorEvent[] = [];
  const push = (event: QueuedErrorEvent): void => {
    if (queue.length < ERROR_QUEUE_LIMIT) queue.push(event);
  };
  const take: TakeQueuedErrors = () => {
    host.removeEventListener('error', push);
    host.removeEventListener('unhandledrejection', push);
    return queue.splice(0);
  };
  const loadCollector = async (): Promise<void> => {
    try {
      (await load()).start(take);
    } catch {
      // 덩어리를 받지 못했거나 시작이 실패했다. 다시 받지 않고, 화면에는 아무 일도 없다
      take();
    }
  };
  const loadInNextTask = (): void => void setTimeout(loadCollector, 0);

  // 잡아채기 단계(셋째 인자 true)로 걸지 않는다. 걸면 그림·글꼴을 받지 못한 사건까지 와 대기열을 채운다
  host.addEventListener('error', push);
  host.addEventListener('unhandledrejection', push);

  if (host.document.readyState === 'complete') loadInNextTask();
  else host.addEventListener('load', loadInNextTask, { once: true });
}
