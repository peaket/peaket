export function latePreloadFrom(o: { entryFiles: string[]; read: (path: string) => string }): string[];
export function seatPreloadFrom(m: { rootMainFiles: string[]; entryJSFiles: Record<string, string[]>; entryCSSFiles: Record<string, { path: string; inlined: boolean }[]>; lateFiles?: string[] }): { v: 1; assets: string[] };
export function writeSeatPreload(o: { distDir: string }): { assets: number };
