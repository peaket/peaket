// 대기실 공지에 붙는 '다음 안내 시각'(명령 7, ADR-0709). 운영자는 시각만 고르고 문장은 아래 틀에 서버가 채운다. 자유 글은 받지 않는다.
// 다시 시작하는 시각으로 읽히지 않게 문장마다 그렇지 않다고 적는다(POL-021 '재개 시각을 약속하지 않는다').
import { CommandInputRejected } from './command-params.js';

export type NoticeLanguage = 'ko' | 'en' | 'ja' | 'zh';

export interface NextNotice {
  readonly atMs: number;
  readonly texts: Readonly<Record<NoticeLanguage, string>>;
}

const STEP_MS = 5 * 60_000;
/** 지금부터 이만큼 안의 시각만 고른다 [가정]. 더 먼 시각은 기다리라는 말로 읽힌다 */
const MAX_AHEAD_MS = 3 * 60 * 60_000;
const KST_OFFSET_MS = 9 * 60 * 60_000;

/** 공연장이 모두 한국에 있어 시각은 한국 시각으로 적고, 외국어 문장에는 한국 시각이라고 밝힌다 */
const TEXTS: Readonly<Record<NoticeLanguage, (hhmm: string) => string>> = {
  ko: (at) => `다음 안내는 ${at}에 이 자리에 올립니다. 다시 시작하는 시각이 아닙니다.`,
  en: (at) => `Our next update will be posted here at ${at} (Korea time). This is not a restart time.`,
  ja: (at) => `次のお知らせは${at}（韓国時間）にここに掲載します。再開時刻ではありません。`,
  zh: (at) => `下一次通知将于${at}（韩国时间）在此发布。这不是恢复时间。`,
};

/** @throws CommandInputRejected 5분 단위가 아니거나, 이미 지났거나, 3시간보다 멀다 */
export function nextNoticeAt(raw: unknown, nowMs: number): NextNotice {
  const atMs = typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
  if (!Number.isFinite(atMs) || atMs % STEP_MS !== 0 || atMs <= nowMs || atMs > nowMs + MAX_AHEAD_MS) throw new CommandInputRejected('INVALID', 'nextNoticeAt');
  const hhmm = new Date(atMs + KST_OFFSET_MS).toISOString().slice(11, 16);
  return { atMs, texts: { ko: TEXTS.ko(hhmm), en: TEXTS.en(hhmm), ja: TEXTS.ja(hhmm), zh: TEXTS.zh(hhmm) } };
}
