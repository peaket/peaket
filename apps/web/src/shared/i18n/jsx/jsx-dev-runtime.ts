// 개발 서버의 JSX 런타임(jsx-runtime.ts와 같은 일)
import * as React from 'react/jsx-dev-runtime';
import { swap } from './swap';

export type { JSX } from 'react/jsx-dev-runtime';
export { Fragment } from 'react/jsx-dev-runtime';

type MakeDev = (type: never, props: unknown, key: string | undefined, isStatic: boolean, source?: unknown, self?: unknown) => unknown;

export const jsxDEV: MakeDev = (type, props, key, isStatic, source, self) => {
  const [t, p] = swap(type, props as Record<string, unknown>);
  return (React.jsxDEV as MakeDev)(t as never, p, key, isStatic, source, self);
};
