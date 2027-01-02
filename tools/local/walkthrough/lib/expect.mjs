// 화면의 글이나 값으로 단언한다. 기다렸는데 보이지 않으면 무엇이 없었는지를 말하며 실패한다.
/** 그 글이 화면에 보일 때까지 기다린다. 숨은 글은 세지 않는다 */
export async function expectText(scope, text, { timeoutMs = 20_000 } = {}) {
  await scope.getByText(text).filter({ visible: true }).first().waitFor({ timeout: timeoutMs }).catch(() => {
    throw new Error(`화면에 보여야 할 글이 없습니다: ${text}`);
  });
}

/** 그 글이 사라질 때까지 기다린다 */
export async function expectGone(scope, text, { timeoutMs = 20_000 } = {}) {
  await scope.getByText(text).filter({ visible: true }).first().waitFor({ state: 'hidden', timeout: timeoutMs }).catch(() => {
    throw new Error(`화면에서 사라져야 할 글이 남아 있습니다: ${text}`);
  });
}

export function expectEqual(what, actual, expected) {
  if (actual !== expected) throw new Error(`${what}: ${JSON.stringify(expected)}이어야 하는데 ${JSON.stringify(actual)}입니다`);
}
