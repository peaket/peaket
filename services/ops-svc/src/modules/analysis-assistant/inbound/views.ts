// 도메인 값을 계약의 모양으로 옮긴다(docs/api/openapi.yaml Analysis*). 화면에 없는 값(SQL을 거절한 까닭, 부른 기록)은 싣지 않는다.
import { followUpText } from '../domain/follow-ups.js';
import type { Answer, Pin, Provenance, Question } from '../domain/question.js';
import type { ResultTable } from '../domain/result-table.js';
import type { Block } from '../domain/templates.js';
import type { PinView } from '../application/pins.js';
import type { ReviewItem } from '../application/reviews.js';
import type { SettingsView } from '../application/settings.js';

const iso = (ms: number): string => new Date(ms).toISOString();

const tableView = ({ columns, rows, rowUnits }: ResultTable) => ({
  columns: columns.map(({ name, label, unit, type, role }) => ({ name, label, unit, type: role === 'TIME' ? 'TIME' : type })),
  rows: rows.map((r) => [...r]),
  rowUnits: [...(rowUnits ?? [])],
});
const blockView = (b: Block) => ({ ...b, points: [...b.points] });
const provenanceView = (p: Provenance) => ({ ...p, events: [...p.events], conditions: [...p.conditions] });

export const answerView = (a: Answer) => ({
  provenance: provenanceView(a.provenance),
  conclusion: a.conclusion,
  explanation: a.explanation,
  blocks: a.blocks.map(blockView),
  alternatives: a.alternatives.map(blockView),
  table: tableView(a.table),
  metrics: a.method.metrics.map(({ label, explain, period, hasSource }) => ({ label, explain, period, hasSource })),
  sql: a.method.sql,
  followUps: a.followUps.map(followUpText),
});

export const questionView = (q: Question) => ({
  questionId: q.questionId,
  conversationId: q.conversationId,
  eventId: q.eventId,
  text: q.text,
  askedAt: iso(q.askedAtMs),
  status: q.status,
  step: q.step,
  answer: q.answer && answerView(q.answer),
  askBack: q.askBack && { question: q.askBack.question, options: [...q.askBack.options] },
  cannotAnswer: q.cannot && { reason: q.cannot.reason, missing: q.cannot.missing, instead: q.cannot.instead.map((m) => m.label) },
  feedback: q.feedback,
});

export const pinSummary = (p: Pin) => ({ pinId: p.pinId, title: p.title, createdAt: iso(p.createdAtMs) });

export const pinView = ({ pin, state, missingName, drawing }: PinView) => ({
  pinId: pin.pinId,
  title: pin.title,
  state,
  missingName,
  provenance: drawing && provenanceView(drawing.provenance),
  block: drawing && blockView(drawing.block),
  table: drawing && tableView(drawing.table),
});

export const reviewView = ({ question: q, isMine, status, showsAnswer }: ReviewItem) => ({
  questionId: q.questionId,
  eventId: q.eventId,
  text: q.text,
  askedAt: iso(q.askedAtMs),
  isMine,
  status,
  expectedAnswer: q.review.expected,
  verdict: q.review.verdict,
  answer: showsAnswer && q.answer ? answerView(q.answer) : null,
});

const usd = (micros: number): number => Math.round(micros / 10_000) / 100;

export const settingsView = ({ settings: s, openness: o, spent, limits }: SettingsView) => ({
  version: s.version,
  isOpen: s.enabled,
  sqlMode: s.sqlMode,
  stoppedReason: s.stoppedReason,
  pilotMembers: [...s.pilotMembers],
  reviewers: [...s.reviewers],
  evaluation: s.evaluation,
  ...o.versions,
  hasRouterKey: o.versions.routerModel !== '',
  hasSqlKey: o.versions.sqlModel !== '',
  canOpen: o.canOpen,
  canPilot: o.canPilot,
  canGeneral: o.canGeneral,
  reviewed: o.tally.checked,
  reviewedCorrect: o.tally.correct,
  recentWrong: o.tally.recentWrong,
  spentUsd: usd(spent.routerMicros + spent.sqlMicros),
  spentSqlUsd: usd(spent.sqlMicros),
  limitUsd: usd(limits.totalMicros),
  limitSqlUsd: usd(limits.sqlMicros),
  changedAt: s.changedAtMs === null ? null : iso(s.changedAtMs),
});
