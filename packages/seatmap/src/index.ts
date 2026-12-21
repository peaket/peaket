// @peaket/seatmap 공개 함수(docs/frontend.md §3.5·§5.2, BUILD_ORDER HOT-110). Worker 진입점은 '@peaket/seatmap/worker'다.
export { LAYOUT_FORMAT, FLAG, LIMITS, LayoutError, decodeLayout, sectionOf, seatIdOf, type DecodedLayout, type SeatMapColumnsFile, type SeatMapShape } from './layout';
export { CELL, HIT_RADIUS, MAX_GRID_CELLS, buildGrids, hitTest, hitAtScreen, cameraFit, type Camera, type SectionGrid } from './grid';
export { STATE, MAX_SUBSCRIBED_SECTIONS, WireError, decodeSnapshot, applySnapshot, decodeFrame, encodeSubscribe, encodeAuth, encodeTimeSync, encodeHeartbeat, encodeBatchInterval, encodeDeltaBatch, applyDelta, type Snapshot, type Frame, type SectionVersions, type DeltaDecision } from './wire';
export { PATTERN_MIN_PX, seatState, seatStyle, drawSeat, contrastRatio, type Ctx2D, type SeatStyle, type ColorMode } from './paint';
export { SeatMapEngine, SEAT_CM, SEAT_DIAMETER_CM, SEAT_DRAW_MIN_PX, DIRECT_DRAW_MIN_PX, SEATS_SECTION_RATIO, ZOOM_STEP, MAX_SEAT_PX, VENUE_FRAME_BORDER_PX, MINIMAP, type Level, type BitmapFactory } from './engine';
export { BitmapCache, BITMAP_MAX_BYTES, CACHE_MAX_BYTES, scaleBucket } from './bitmaps';
export { FEW_RATIO, STATUS_LABEL, sectionTiers, sectionTierMask, sectionStatus, overviewPalette, pointInPolygon, type SectionStatus } from './overview';
export { ToWorker, FromWorker, Admission, LIST_STATES } from './protocol';
export { absoluteUrl, canUseWorker, createSeatMap, type SeatMapClient, type CreateOptions, type Mode } from './client';
export { ClockSync, CLOCK_SAMPLES, deltaE2eMs } from './clock';
export { createSeatConnection, closeDecision, SEATS_PROTOCOL, AUTH_PROTOCOL_PREFIX, HEARTBEAT_TIMEOUT_MS, TIME_SYNC_MS, type SeatConnection, type SeatConnectionDeps, type SeatSocket, type ConnectionState, type EndReason, type StateDetail, type CloseDecision } from './connection';
export { createDeltaSync, type DeltaSync, type DeltaSyncDeps, type DeltaSyncEngine } from './delta-sync';
