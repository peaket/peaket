'use client';
// 가져오기 대화상자(ADR-0264 결정 9, ADR-0613, d5 §6.5 '가져오기 결과'): 형식을 고르고 파일을 끌어 놓거나 고른다. 10MB를 넘거나 압축 파일이거나
// 확장자·내용이 고른 형식과 다르면 고르자마자 까닭을 보이고 보내지 않는다. 형식을 바꾸면 고른 파일을 비운다.
// 오류는 표(줄·칸·쉬운 문구)로 보이고 반영하지 않는다. SVG에서 읽지 않은 요소는 이름만 글자로 보인다(svg·foreignObject 요소를 문서에 넣지 않는다).
// ok면 [에디터에 올리기]이고 지금 배치가 있으면 바꿀지 먼저 묻는다. 반영은 문서 바꾸기 명령 하나라 되돌릴 수 있다.
import { type DragEvent, useRef, useState } from 'react';
import { CSV_HEADER } from '../model/export';
import { importFileProblem, type ImportFormat, type ImportRow, type ImportView } from '../model/import-check';
import type { EditorStore } from '../model/store';
import { applyImport, sendImport } from './controller';
import { ImportFileBox } from './ImportFileBox';
import { LiveDialog } from './LiveDialog';

const FORMATS = ['SVG', 'JSON', 'CSV'] as const;
const FORMAT_GUIDE: Record<ImportFormat, string> = {
  SVG: '구역 도형마다 이름(data-section 또는 id)이 있어야 합니다. 에디터에서 내보낸 SVG도 됩니다.',
  JSON: '에디터에서 내보낸 JSON과 같은 모양이어야 합니다.',
  CSV: `첫 줄의 칸이 차례대로 ${CSV_HEADER.join(', ')}이어야 합니다.`,
};
const ERROR_ID = 'import-error';

export function ImportDialog({ store, productionId, onClose, onApplied, onNotFound }: { store: EditorStore; productionId: string | null; onClose: () => void; onApplied: () => void; onNotFound: () => void }) {
  const [format, setFormat] = useState<ImportFormat>('JSON');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [view, setView] = useState<ImportView | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  /** 마지막으로 고른 차례. 큰 파일을 살피는 사이에 다시 고르면 앞의 결과를 버린다 */
  const latestPick = useRef(0);
  const hasLayout = store.getState().doc.order.length > 0 || store.getState().doc.stage.length > 0;
  const clearResult = () => {
    setView(null);
    setMessage(null);
    setConfirm(false);
  };
  const forgetPick = () => {
    latestPick.current++;
    setFile(null);
    clearResult();
  };
  const changeFormat = (next: ImportFormat) => {
    setFormat(next);
    forgetPick();
  };
  const refuse = (why: string) => {
    forgetPick();
    setMessage(why);
  };
  const pick = async (picked: File) => {
    forgetPick();
    const turn = latestPick.current;
    const problem = await importFileProblem(format, picked);
    if (turn !== latestPick.current) return;
    if (problem) refuse(problem);
    else setFile(picked);
  };
  // 상자를 조금 벗어나 놓아도 브라우저가 그 파일을 열어 화면이 바뀌지 않게 대화상자 안쪽 전체로 받는다
  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    if (!busy) setIsDragOver(true);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const [dropped, ...more] = e.dataTransfer.files;
    if (busy || !dropped) return;
    if (more.length > 0) refuse('파일은 한 번에 하나만 가져올 수 있습니다');
    else void pick(dropped);
  };
  const send = async () => {
    if (!file) return;
    setBusy(true);
    clearResult();
    try {
      const r = await sendImport(productionId, format, file);
      if (r.kind === 'refused') refuse(r.text);
      else if (r.kind === 'message') {
        setMessage(r.text);
        if (r.text === '공연을 찾을 수 없습니다') onNotFound();
      } else setView(r.view);
    } finally {
      setBusy(false);
    }
  };
  const apply = () => {
    if (!view?.layout) return;
    if (hasLayout && !confirm) return setConfirm(true);
    if (applyImport(store, view.layout)) {
      onApplied();
      onClose();
    }
  };
  return (
    <LiveDialog id="import-dialog" title="좌석맵 파일 가져오기" onClose={onClose} maxWidth={560}>
      <div className="col" style={{ gap: 20 }} onDragOver={onDragOver} onDragLeave={() => setIsDragOver(false)} onDrop={onDrop}>
        <fieldset className="field" disabled={busy} aria-describedby="import-format-guide">
          <legend className="label" style={{ marginBottom: 6 }}>
            파일 형식
          </legend>
          <div className="seg" style={{ display: 'flex' }}>
            {FORMATS.map((f) => (
              <label key={f} className={`seg-item grow has-focus-visible:outline-2 has-focus-visible:outline-(--focus-ring) ${format === f ? 'is-active' : ''}`}>
                <input className="sr-only" type="radio" name="import-format" value={f} checked={format === f} onChange={() => changeFormat(f)} />
                {f}
              </label>
            ))}
          </div>
          <p className="hint" id="import-format-guide" style={{ overflowWrap: 'anywhere' }}>
            {FORMAT_GUIDE[format]}
          </p>
        </fieldset>
        <div className="field">
          <span className="label">파일</span>
          <ImportFileBox format={format} file={file} isDragOver={isDragOver} errorId={message ? ERROR_ID : undefined} disabled={busy} onPick={(picked) => void pick(picked)} />
          {message ? (
            <p className="error-msg" id={ERROR_ID} role="alert">
              <i className="ic ic-alert-circle" aria-hidden="true" />
              {message}
            </p>
          ) : null}
        </div>
        {view && !view.ok ? <ImportErrors rows={view.rows} count={view.errorCount} /> : null}
        {view?.ok && !confirm ? (
          <div className="banner banner-success" role="status">
            <i className="ic ic-check-circle" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">파일을 읽었습니다</span>
              에디터에 올린 뒤에도 되돌리기로 되돌릴 수 있습니다.
            </div>
          </div>
        ) : null}
        {confirm ? (
          <div className="banner banner-warning" role="alert">
            <i className="ic ic-alert" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">지금 좌석맵을 가져온 파일로 바꿉니다</span>
              [바꾸기]를 누르면 바뀝니다.
            </div>
          </div>
        ) : null}
        {view?.ignoredText ? (
          <p className="hint" role="status" data-testid="import-ignored" style={{ overflowWrap: 'anywhere' }}>
            {view.ignoredText}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose}>
            닫기
          </button>
          {view?.ok ? (
            <button className="btn btn-primary" type="button" onClick={apply}>
              {confirm ? '바꾸기' : '에디터에 올리기'}
            </button>
          ) : (
            <button className="btn btn-primary" type="button" disabled={!file || busy || view !== null} aria-busy={busy} onClick={() => void send()}>
              {busy ? '가져오는 중입니다' : '가져오기'}
            </button>
          )}
        </div>
      </div>
    </LiveDialog>
  );
}

function ImportErrors({ rows, count }: { rows: readonly ImportRow[]; count: number }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="banner banner-danger" role="alert">
        <i className="ic ic-alert-circle" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">{`고칠 곳이 ${count.toLocaleString('ko-KR')}개 있어 반영하지 않았습니다`}</span>
          파일을 고친 뒤 다시 골라 주세요.
        </div>
      </div>
      <div className="table-wrap table-scroll" role="region" aria-label="가져오기 오류 행" tabIndex={0} style={{ maxHeight: 240 }}>
        <table className="table dense">
          <thead>
            <tr>
              <th scope="col">줄</th>
              <th scope="col">칸</th>
              <th scope="col">내용</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="num">{r.line > 0 ? `${r.line}행` : '-'}</td>
                <td>{r.field}</td>
                <td>{r.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
