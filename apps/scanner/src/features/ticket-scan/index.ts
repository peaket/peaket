// 카메라로 읽은 입장 QR의 판정·예외 통과·소리와 진동 알림
export { browserFeedbackPort } from './model/feedback-io.ts';
export { emitFeedback, feedbackOf } from './model/feedback.ts';
export { messageOf, type JudgeOutcome } from './model/judge.ts';
export { OVERRIDE_NOTE_MAX, OVERRIDE_REASONS, OVERRIDE_SEARCH_LIMIT, findOverrideTickets, runOverride, type OverrideInput, type OverrideTicket } from './model/override.ts';
export { createSameQrFilter, eventIdOf, runScan, scannerSessionIdOf, type JudgeInput } from './model/scan-flow.ts';
export { useCamera } from './model/use-camera.ts';
export { useQrReader, useScanWorker } from './model/use-qr-reader.ts';
export { VERIFY_WINDOW_MS, VerifyMode, type ScanMode } from './model/verify-mode.ts';
export { CodeCamera } from './ui/CodeCamera';
