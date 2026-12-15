// 앱 전체의 JSX 런타임(tsconfig.json jsxImportSource). React의 것을 그대로 쓰되 요소마다 swap을 한 번 거친다.
import * as React from 'react/jsx-runtime';
import { swap } from './swap';

export type { JSX } from 'react/jsx-runtime';
export { Fragment } from 'react/jsx-runtime';

type Make = (type: never, props: unknown, key?: string) => unknown;
const through =
  (make: Make): Make =>
  (type, props, key) => {
    const [t, p] = swap(type, props as Record<string, unknown>);
    return make(t as never, p, key);
  };

export const jsx = through(React.jsx as Make);
export const jsxs = through(React.jsxs as Make);
