// 저장소의 통과 감시: 진짜(메모리나 실제 Redis) 구현을 그대로 부르면서 부른 메서드 이름만 차례대로 적는다. 결과를 지어내지 않는다.
// '무엇을 더 부르지 않는가'(예: 홀드를 구매 세션 상태에 따로 적지 않는다)를 볼 때 쓴다.

/**
 * @param inner 감쌀 구현. 비공개 칸(#)이 있어도 되게 메서드는 inner를 this로 부른다
 * @param calls 부른 메서드 이름이 쌓이는 곳
 * @param before 부르기 바로 전에 메서드 이름을 받는다. 여기서 던지면 그 호출이 그 오류로 실패한다(장애 주입)
 */
export function watched<T extends object>(inner: T, calls: string[], before?: (method: string) => void): T {
  return new Proxy(inner, {
    get(target, name) {
      const member: unknown = Reflect.get(target, name, target);
      if (typeof member !== 'function') return member;
      return async (...args: unknown[]) => {
        calls.push(String(name));
        before?.(String(name));
        return (member as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}
