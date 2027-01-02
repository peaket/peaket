'use client';
// 좌석맵 편집 화면(ADR-0264): 도구 막대·계층 트리·캔버스(Konva, CMP-051)·속성·요약. 공연의 배치본과 등록 전 초안이 함께 쓴다(ADR-0607).
// 저장하지 않은 채 떠나면 확인을 묻고(결정 32), 저장 요청이 오가는 동안은 편집을 받지 않는다(결정 30).
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { useQueryClient } from '@tanstack/react-query';
import { productionChanged } from '@/shared/api/queries/productions';
import { sameTabLink } from '@/shared/lib/same-tab-link';
import { mountSeatmapCanvas, type CanvasHandle } from '@/features/seatmap-canvas';
import { sectionsInOrder } from '../model/doc';
import type { ExportedFile, ExportFormat } from '../model/export';
import { removeShapeCmd, seatsCmd, type EditorStore } from '../model/store';
import { canSave, fieldLabel, TEXT, type SaveAnswer } from '../model/save-answer';
import { moveSeats } from '../model/refine';
import { moveBy } from '../model/section-move';
import { NUDGE_BIG_CM, NUDGE_CM } from '../model/shapes';
import { canvasHost } from './canvas-host';
import { deleteSelectedSeats, exportDoc, jobError, refine, reload, save } from './controller';
import { ImportDialog } from './ImportDialog';
import { LiveDialog } from './LiveDialog';
import { type Notice, NoticeBar } from './NoticeBar';
import { PropsArea } from './Panels';
import { Preview } from './Preview';
import { Summary } from './Summary';
import { SelectionBar, Toolbar } from './Toolbar';
import { Tree } from './Tree';

const kstTime = (t: number) => new Date(t + 9 * 3_600_000).toISOString().slice(11, 16);
/** 앱 안 링크를 누를 때 묻는 말(beforeunload는 브라우저 문구다) */
const LEAVE_TEXT = '저장하지 않은 변경이 있습니다. 이 화면을 떠날까요?';

const KB = 1024;
const EXPORT_USE: Record<ExportFormat, string> = {
  JSON: '에디터로 다시 가져와 이어서 고칠 수 있습니다',
  CSV: '엑셀에서 좌석을 표로 볼 수 있고 다시 가져올 수도 있습니다',
  SVG: '브라우저로 열어 볼 수 있고 다시 가져올 수도 있습니다',
};
/** 내려받은 파일의 이름·크기와 쓰임. 다 싣지 못했으면 경고로 알린다 */
function exportNotice(format: ExportFormat, file: ExportedFile): Notice {
  const size = `${Math.ceil(new Blob([file.text]).size / KB).toLocaleString('ko-KR')}KB`;
  const about = `${file.name} · ${size}`;
  if (file.skippedSections > 0) return { tone: 'warning', title: `좌석이 없는 구역 ${file.skippedSections}개를 빼고 ${format}로 내보냈습니다`, detail: `${about} · CSV에는 좌석이 있는 구역만 실립니다` };
  return { tone: 'success', title: `좌석맵을 ${format} 파일로 내보냈습니다`, detail: `${about} · ${EXPORT_USE[format]}` };
}

const inField = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);

interface WorkspaceProps {
  store: EditorStore;
  /** 저장할 공연. 등록하기 전 초안이면 null이고 [좌석맵 저장]이 없다(초안은 저절로 저장된다) */
  productionId: string | null;
  onNotFound: () => void;
  /** 방금 고른 템플릿의 이름. 무엇을 고칠지 먼저 알린다(d5 §6.5 '템플릿으로 시작함') */
  templateName?: string | undefined;
  /** [좌석맵 저장]이 끝났다 */
  onSaved?: () => void;
}

/** 템플릿은 그 공연장의 실제 배치가 아니다 */
const templateNotice = (name: string): Notice => ({ tone: 'success', title: `템플릿 '${name}'로 시작했습니다`, detail: '공연장 배치도와 맞게 도형과 좌석을 고치세요.' });

export function Workspace({ store, productionId, templateName, onNotFound, onSaved }: WorkspaceProps) {
  const step = useStore(store, (s) => s.step);
  const locked = useStore(store, (s) => s.locked);
  const changes = useStore(store, (s) => s.changes);
  const [scale, setScale] = useState(1);
  const queryClient = useQueryClient();
  const saving = useStore(store, (s) => s.saving);
  const [busyUntil, setBusyUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [answer, setAnswer] = useState<SaveAnswer | { kind: 'blocked'; text: string } | null>(null);
  // 422 표의 자리 이름은 보낸 때의 구역 이름으로 읽는다
  const [sentNames, setSentNames] = useState<readonly string[]>([]);
  const [notice, setNotice] = useState<Notice | null>(() => (templateName === undefined ? null : templateNotice(templateName)));
  const [message, setMessage] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [refill, setRefill] = useState<{ n: number; go: () => void } | null>(null);
  const [working, setWorking] = useState(false);
  const canvasEl = useRef<HTMLDivElement>(null);
  const canvas = useRef<CanvasHandle | null>(null);
  // 앱 안 링크에서 떠나기로 한 뒤에는 브라우저 확인을 다시 묻지 않는다
  const leaving = useRef(false);

  // 캔버스(Konva)는 이 덩어리에서만 실린다
  useEffect(() => {
    if (step === 4 || !canvasEl.current) return;
    const h = mountSeatmapCanvas(canvasEl.current, canvasHost(store, setScale, setMessage));
    canvas.current = h;
    return () => {
      h.destroy();
      canvas.current = null;
    };
  }, [store, step === 4]);

  // 저장하지 않은 편집이 있으면 떠날 때 묻는다. 등록 전 초안은 이 브라우저에 저절로 저장되고 위저드 안에서 단계를 오가므로 묻지 않는다
  useEffect(() => {
    if (changes === 0 || productionId === null) return;
    const onLeave = (e: BeforeUnloadEvent) => {
      if (leaving.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    // 앱 안 이동(빵부스러기·셸 메뉴 링크)은 beforeunload가 없어 누르기를 캡처 단계에서 먼저 받아 묻는다(ADR-0264 결정 32)
    const onClick = (e: MouseEvent) => {
      if (!sameTabLink(e)) return;
      if (window.confirm(LEAVE_TEXT)) {
        leaving.current = true;
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('beforeunload', onLeave);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onLeave);
      window.removeEventListener('click', onClick, true);
    };
  }, [changes, productionId]);

  // 429·503 뒤 Retry-After 동안 [좌석맵 저장]을 잠근다
  useEffect(() => {
    if (busyUntil === null || busyUntil <= now) return;
    const t = setTimeout(() => setNow(Date.now()), busyUntil - now + 20);
    return () => clearTimeout(t);
  }, [busyUntil, now]);

  // 키보드: 되돌리기·다시 하기, 화살표 10cm·Shift 1m, 지우기, Esc
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (inField(e.target) || document.querySelector('[aria-modal="true"]')) return;
      const s = store.getState();
      // 저장 중에는 편집 키를 받지 않는다(저장소도 명령을 받지 않는다)
      if (s.saving) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
        return;
      }
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const a = arrows[e.key];
      if (a) {
        const d = e.shiftKey ? NUDGE_BIG_CM : NUDGE_CM;
        if (s.step === 3 && s.seatSel.size > 0) {
          e.preventDefault();
          const r = moveSeats(s.doc, s.seatSel, a[0] * d, a[1] * d);
          s.exec(seatsCmd(s.doc, '좌석 옮기기', r.changes));
        } else if (s.step === 1 && s.sel) {
          e.preventDefault();
          s.exec(moveBy(s.doc, s.sel, a[0] * d, a[1] * d).cmd);
        }
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (s.step === 3 && s.seatSel.size > 0) deleteSelectedSeats(store);
        else if (s.step === 1 && s.sel) s.exec(removeShapeCmd(s.doc, s.sel));
        return;
      }
      if (e.key === 'Escape') {
        s.select(null);
        s.selectSeats([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);

  const onSave = async () => {
    if (store.getState().saving || productionId === null) return;
    setMessage(null);
    setSentNames(sectionsInOrder(store.getState().doc).map((x) => x.name));
    const a = await save(store, productionId);
    setAnswer(a.kind === 'saved' ? null : a);
    if (a.kind === 'saved') {
      setSavedAt(kstTime(Date.now()));
      setNotice(a.notice === null ? null : { tone: 'warning', title: '좌석맵을 저장했습니다', detail: a.notice });
      setBusyUntil(null);
      // 승인된 공연이면 재승인 대기로 바뀌고 진행 단계도 달라진다
      void productionChanged(queryClient, productionId);
      onSaved?.();
    } else if (a.kind === 'busy') {
      setBusyUntil(a.retryAt);
      setNow(Date.now());
    } else if (a.kind === 'notFound') onNotFound();
  };
  const onExport = async (f: ExportFormat) => {
    try {
      const out = await exportDoc(store, productionId, f);
      setNotice(exportNotice(f, out));
    } catch (e) {
      const t = jobError(e);
      if (t) setMessage(t);
    }
  };
  const onReload = async () => {
    if (store.getState().saving || productionId === null) return;
    if (store.getState().changes > 0 && !window.confirm('저장하지 않은 변경을 버리고 서버의 좌석맵을 다시 불러올까요?')) return;
    if (await reload(store, productionId)) setAnswer(null);
    else setMessage('좌석맵을 불러오지 못했습니다. 다시 해 주세요');
  };
  const onRefine = async (t: 'align' | 'distribute' | 'aisle' | 'renumber') => {
    setWorking(true);
    try {
      await refine(store, t);
    } catch (e) {
      const m = jobError(e);
      if (m) setMessage(m);
    } finally {
      setWorking(false);
    }
  };

  const saveLocked = !canSave(busyUntil, now);
  return (
    <div className="col gap-4" style={{ flex: 1 }}>
      {locked && answer?.kind !== 'locked' ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-lock" aria-hidden="true" />
          <div className="banner-body">{TEXT.locked}</div>
        </div>
      ) : null}
      {answer?.kind === 'conflict' ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">{answer.text}</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void onExport('JSON')}>
            JSON으로 내보내기
          </button>
          <button className="btn btn-outline btn-sm" type="button" disabled={saving} onClick={() => void onReload()}>
            다시 불러오기
          </button>
        </div>
      ) : null}
      {answer?.kind === 'locked' ? (
        // 저장이 잠김 409로 끝났다: 화면을 잠그고, 문서에 남은 도형·좌석·등급 변경은 다음 저장도 막으므로 다시 불러오라고 안내한다(ADR-0264 결정 33)
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-lock" aria-hidden="true" />
          <div className="banner-body">
            {answer.text}
            <br />
            {TEXT.lockedGuide}
          </div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void onExport('JSON')}>
            JSON으로 내보내기
          </button>
          <button className="btn btn-outline btn-sm" type="button" disabled={saving} onClick={() => void onReload()}>
            다시 불러오기
          </button>
        </div>
      ) : null}
      {answer && answer.kind !== 'conflict' && answer.kind !== 'invalid' && answer.kind !== 'saved' && answer.kind !== 'locked' ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">{answer.text}</div>
          {answer.kind === 'unknown' ? (
            <button className="btn btn-outline btn-sm" type="button" disabled={saving} onClick={() => void onReload()}>
              다시 불러오기
            </button>
          ) : null}
        </div>
      ) : null}
      {answer?.kind === 'invalid' ? (
        <div className="banner banner-danger col" role="alert" style={{ alignItems: 'stretch' }}>
          <div className="banner-body">{answer.text}</div>
          <div className="table-wrap table-scroll" role="region" aria-label="저장 오류" tabIndex={0} style={{ maxHeight: 220 }}>
            <table className="table dense">
              <thead>
                <tr>
                  <th scope="col">자리</th>
                  <th scope="col">내용</th>
                </tr>
              </thead>
              <tbody>
                {answer.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{fieldLabel(r.field, sentNames)}</td>
                    <td>{r.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {notice ? <NoticeBar notice={notice} onClose={() => setNotice(null)} /> : null}
      {message ? (
        <p className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {message}
        </p>
      ) : null}

      <Toolbar
        store={store}
        scale={scale}
        saveLocked={saveLocked}
        savedAt={savedAt}
        onZoom={(f) => canvas.current?.zoomBy(f)}
        onFit={() => canvas.current?.fit()}
        onSave={productionId === null ? null : () => void onSave()}
        onImport={() => setImportOpen(true)}
        onExport={(f) => void onExport(f)}
      />
      {step === 3 ? <SelectionBar store={store} busy={working} onRefine={(t) => void onRefine(t)} onDelete={() => deleteSelectedSeats(store)} /> : null}

      <div className="grid gap-4 lg:[grid-template-columns:minmax(0,2fr)_minmax(0,7fr)_minmax(0,3fr)]" style={{ alignItems: 'stretch' }}>
        <section className="card col" style={{ padding: '12px 8px', gap: 10, minWidth: 0 }} aria-labelledby="h-tree">
          <h2 className="t-md fw-b" id="h-tree" style={{ padding: '0 4px' }}>
            좌석 계층
          </h2>
          <Tree store={store} />
        </section>
        <section className="card col" id="canvas-panel" role="tabpanel" aria-label={['배치 그리기', '좌석 채우기', '좌석 다듬기', '미리보기'][step - 1]} style={{ padding: 10, gap: 8, minWidth: 0 }}>
          {step === 4 ? <Preview store={store} /> : <div ref={canvasEl} data-testid="seatmap-canvas" data-reflow-exception="" style={{ width: '100%', height: 560, borderRadius: 8, overflow: 'hidden', background: '#f2f3f5', touchAction: 'none' }} />}
        </section>
        <section className="card col" style={{ padding: '14px 12px', gap: 12, minWidth: 0 }} aria-label="속성">
          <PropsArea store={store} onMessage={setMessage} onDone={(title) => setNotice({ tone: 'success', title })} onConfirmRefill={(n, go) => setRefill({ n, go })} />
        </section>
      </div>
      <Summary store={store} />

      {importOpen ? <ImportDialog store={store} productionId={productionId} onClose={() => setImportOpen(false)} onApplied={() => setNotice({ tone: 'success', title: '가져온 파일로 바꿨습니다', detail: '실행 취소로 되돌릴 수 있습니다' })} onNotFound={onNotFound} /> : null}
      {refill ? (
        <LiveDialog id="refill-dialog" role="alertdialog" title="이미 좌석이 있는 구역입니다" onClose={() => setRefill(null)} maxWidth={420}>
          <p className="t-sm">{`이 구역의 좌석 ${refill.n.toLocaleString('ko-KR')}석을 지우고 새로 채웁니다`}</p>
          <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-outline" type="button" onClick={() => setRefill(null)}>
              그대로 두기
            </button>
            <button className="btn btn-danger" type="button" onClick={() => { refill.go(); setRefill(null); }}>
              지우고 채우기
            </button>
          </div>
        </LiveDialog>
      ) : null}
    </div>
  );
}
