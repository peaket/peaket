// F-07-12 FE-T31 공용 단계 표시(CMP-013 .stepper)의 좁은 폭 배치 시험.
// SCR-063 라이브 개요의 7단계가 360·768에서 한 줄로 그려져 문서를 넓히던 결함(2026-12-02, F-07-9 이관)을 막는다.
// 화면은 휴대폰 세로·태블릿 격자를 따로 고르지만(d5 §3.9), 공용 규칙 자체도 넘칠 때 줄을 바꿔야 한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const kit = stripComments(readFileSync(new URL('../src/styles/kit.css', import.meta.url), 'utf8'));
const tokens = JSON.parse(readFileSync(new URL('../../../docs/design/tokens.json', import.meta.url), 'utf8'));

/** 선택자 하나의 선언을 이름→값으로 읽는다(키트는 한 줄 규칙이다) */
function rule(selector) {
  const m = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`).exec(kit);
  assert.ok(m, `${selector} 규칙이 없다`);
  return Object.fromEntries(
    m[1]
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => {
        const at = x.indexOf(':');
        return [x.slice(0, at).trim(), x.slice(at + 1).trim()];
      }),
  );
}

test('F-07-12 FE-T31 .stepper는 폭이 모자라면 줄을 바꾸고 줄 사이 간격은 space.2 토큰과 같다', () => {
  const stepper = rule('.stepper');
  assert.equal(stepper.display, 'flex');
  assert.equal(stepper['flex-wrap'], 'wrap', '한 줄 고정이면 7단계가 360·768에서 문서를 넓힌다');
  assert.equal(stepper.gap, tokens.space['2'].$value, `gap은 space.2(${tokens.space['2'].$value})여야 한다`);
  // 단계 하나의 이름은 낱말 중간에서 끊지 않고, 줄바꿈은 단계와 단계 사이에서 일어난다
  assert.equal(rule('.step')['white-space'], 'nowrap');
  // 연결선은 줄어들 수 있어야 줄바꿈한 줄이 다시 넘치지 않는다
  const line = rule('.step-line');
  assert.match(line.flex, /^1 1 /);
  assert.notEqual(line['min-width'], '0');
});
