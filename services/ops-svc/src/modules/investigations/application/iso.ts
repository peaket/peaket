/** 응답에 싣는 시각(UTC ISO 8601). 없는 시각은 null 그대로다 */
export const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());
