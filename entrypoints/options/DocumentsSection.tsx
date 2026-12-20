import { useEffect, useRef, useState, type FormEvent } from 'react';
import { editDoc } from '@/lib/docs/editDoc';
import { downloadBlob } from '@/lib/ui/download';
import { base64ToBytes, bytesToBase64 } from '@/utils/base64';
import { deleteDoc, getDoc, listDocs, saveDoc, type DocKind, type DocMeta } from '@/utils/storage';
import { Button, INPUT, Section, Status, errorMessage, type StatusMessage } from '@/lib/ui/components';

const KIND_LABEL: Record<DocKind, string> = {
  resume: 'Resume',
  cover_letter: 'Cover letter',
  transcript: 'Transcript',
};

const DEFAULT_ID: Record<DocKind, string> = {
  resume: 'resume-default',
  cover_letter: 'cover-letter',
  transcript: 'transcript',
};

const DOC_ID = /^[a-z0-9][a-z0-9-]*$/;
const LARGE_FILE = 5 * 1024 * 1024; // 不少 ATS 限制 5 MB
const PREVIEW_CHARS = 2000;

function parseTags(input: string): string[] {
  return [...new Set(input.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))];
}

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const CELL = 'py-2 pr-4 align-middle';

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
}

function isPdf(bytes: Uint8Array): boolean {
  return new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';
}

/** 正在编辑的那一行：originalId 是改之前的 ID */
type Draft = { originalId: string; id: string; kind: DocKind; fileName: string; tags: string };

export function DocumentsSection() {
  const [docs, setDocs] = useState<DocMeta[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<DocKind>('resume');
  const [id, setId] = useState(DEFAULT_ID.resume);
  const [fileName, setFileName] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const [preview, setPreview] = useState<{ id: string; text: string } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  function chooseFile(f: File | null) {
    setFile(f);
    setFileName(f?.name ?? '');
  }

  async function refresh() {
    try {
      setDocs(await listDocs());
    } catch (e) {
      setMessage({ tone: 'error', text: `Could not load documents: ${errorMessage(e)}` });
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  function changeKind(next: DocKind) {
    if (id === DEFAULT_ID[kind]) setId(DEFAULT_ID[next]); // 只在用户没改过 id 时跟着换
    setKind(next);
  }

  async function upload(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    if (docs?.some((d) => d.id === id) && !confirm(`Replace the existing "${id}"?`)) return;

    setBusy(true);
    setMessage(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isPdf(bytes)) throw new Error(`${file.name} is not a PDF`);
      const base64 = bytesToBase64(bytes);

      let text = '';
      let extractError = '';
      try {
        const { extractPdfText } = await import('@/lib/docs/pdfText'); // pdf.js 很大，用到时才加载
        text = await extractPdfText(bytes.slice()); // pdf.js 会转移 buffer，传一份副本
      } catch (err) {
        extractError = errorMessage(err);
      }

      await saveDoc({
        id,
        kind,
        fileName: fileName.trim() || file.name,
        mime: 'application/pdf',
        tags: parseTags(tags),
        updatedAt: Date.now(),
        base64,
        text,
      });
      await refresh();

      const notes: string[] = [];
      if (bytes.length > LARGE_FILE) notes.push('the file is over 5 MB, which some ATS reject');
      if (extractError) notes.push(`text extraction failed (${extractError})`);
      else if (!text) notes.push('no text found (scanned PDF?), so LLM answers will lack resume context');
      setMessage(
        notes.length
          ? { tone: 'warn', text: `Saved "${id}", but ${notes.join('; ')}.` }
          : { tone: 'ok', text: `Saved "${id}" (${text.length.toLocaleString()} characters of text extracted).` },
      );

      setFile(null);
      setFileName('');
      setTags('');
      if (fileInput.current) fileInput.current.value = '';
      if (preview?.id === id) setPreview(null);
    } catch (err) {
      setMessage({ tone: 'error', text: `Upload failed: ${errorMessage(err)}` });
    } finally {
      setBusy(false);
    }
  }

  async function togglePreview(docId: string) {
    if (preview?.id === docId) return setPreview(null);
    const doc = await getDoc(docId);
    setPreview({ id: docId, text: doc?.text ?? '' });
  }

  async function download(docId: string) {
    const doc = await getDoc(docId);
    if (doc) downloadBlob(doc.fileName, new Blob([base64ToBytes(doc.base64)], { type: doc.mime }));
  }

  function startEdit(d: DocMeta) {
    setDraft({ originalId: d.id, id: d.id, kind: d.kind, fileName: d.fileName, tags: d.tags.join(', ') });
    setMessage(null);
  }

  async function saveEdit() {
    if (!draft) return;
    try {
      const { doc, renamedReferences } = await editDoc(draft.originalId, {
        id: draft.id.trim(),
        kind: draft.kind,
        fileName: draft.fileName.trim(),
        tags: parseTags(draft.tags),
      });
      setDraft(null);
      if (preview?.id === draft.originalId) setPreview(null);
      await refresh();
      const refCount = renamedReferences ? renamedReferences.queue + renamedReferences.applications : 0;
      const refs = !renamedReferences
        ? ''
        : refCount === 0
          ? ` Renamed from "${draft.originalId}".`
          : ` Renamed from "${draft.originalId}"; updated ${renamedReferences.queue} queued job(s) and ${renamedReferences.applications} application record(s) that used it.`;
      setMessage({ tone: 'ok', text: `Updated "${doc.id}".${refs}` });
    } catch (e) {
      setMessage({ tone: 'error', text: `Update failed: ${errorMessage(e)}` });
    }
  }

  async function remove(docId: string) {
    if (!confirm(`Delete "${docId}"?`)) return;
    try {
      await deleteDoc(docId);
      if (preview?.id === docId) setPreview(null);
      await refresh();
      setMessage({ tone: 'ok', text: `Deleted "${docId}".` });
    } catch (e) {
      setMessage({ tone: 'error', text: `Delete failed: ${errorMessage(e)}` });
    }
  }

  const idValid = DOC_ID.test(id);

  return (
    <Section
      title="Documents"
      description={
        <>
          <p>
            PDFs are stored inside the extension and uploaded to ATS forms from there. Their text is extracted for LLM
            context. Uploading with an existing ID replaces the file; use Edit to change the ID, type, file name or tags
            without re-uploading.
          </p>
          <p>
            A resume&apos;s tags are job-title keywords: the resume matching the most of them is picked for a job. With
            no match or a tie, the resume tagged <code>default</code> is used.
          </p>
        </>
      }
    >
      <form onSubmit={upload} className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-2">
        <label htmlFor="doc-file">File</label>
        <div>
          <input
            id="doc-file"
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
          />
          {/* 原生文件框太不显眼：用一个可点击、可拖放的区域代替，点它等于点上面的 input */}
          <label
            htmlFor="doc-file"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              chooseFile(e.dataTransfer.files[0] ?? null);
            }}
            className={`flex cursor-pointer items-center gap-3 rounded-md border-2 border-dashed px-4 py-3 transition-colors ${
              dragging
                ? 'border-slate-500 bg-slate-100'
                : file
                  ? 'border-green-400 bg-green-50'
                  : 'border-slate-300 hover:border-slate-400 hover:bg-slate-50'
            }`}
          >
            <span className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium shadow-sm">
              {file ? 'Change…' : 'Choose PDF…'}
            </span>
            <span className={file ? 'text-slate-800' : 'text-slate-500'}>
              {file ? `${file.name} · ${formatSize(file.size)}` : 'or drop a PDF here'}
            </span>
          </label>
        </div>

        <label htmlFor="doc-kind">Type</label>
        <select id="doc-kind" className={`${INPUT} w-48`} value={kind} onChange={(e) => changeKind(e.target.value as DocKind)}>
          {(Object.keys(KIND_LABEL) as DocKind[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>

        <label htmlFor="doc-id">ID</label>
        <div className="flex items-center gap-2">
          <input id="doc-id" className={`${INPUT} w-48 font-mono`} value={id} onChange={(e) => setId(e.target.value)} />
          {!idValid && <span className="text-red-700">lowercase letters, digits and “-”</span>}
        </div>

        <label htmlFor="doc-name">Upload as</label>
        <input
          id="doc-name"
          className={INPUT}
          value={fileName}
          placeholder="File name the ATS will see, e.g. Jane_Doe_Resume.pdf"
          onChange={(e) => setFileName(e.target.value)}
        />

        <label htmlFor="doc-tags">Tags</label>
        <input
          id="doc-tags"
          className={INPUT}
          value={tags}
          placeholder="Comma-separated title keywords, e.g. robotics, perception (or default)"
          onChange={(e) => setTags(e.target.value)}
        />

        <div />
        <div>
          <Button type="submit" variant="primary" disabled={!file || !idValid || busy}>
            {busy ? 'Saving…' : 'Save document'}
          </Button>
        </div>
      </form>

      <Status message={message} />

      {docs === null ? (
        <p className="text-slate-500">Loading…</p>
      ) : docs.length === 0 ? (
        <p className="text-slate-500">No documents yet.</p>
      ) : (
        <table className="w-full text-left">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr>
              <th className={`${CELL} font-medium`}>ID</th>
              <th className={`${CELL} font-medium`}>Type</th>
              <th className={`${CELL} font-medium`}>Upload as</th>
              <th className={`${CELL} font-medium`}>Tags</th>
              <th className={`${CELL} font-medium`}>Updated</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {docs.map((d) =>
              draft?.originalId === d.id ? (
                <tr key={d.id} className="border-b border-slate-100 bg-amber-50/50">
                  <td className="py-2 pr-2">
                    <input
                      aria-label="ID"
                      className={`${INPUT} w-full font-mono ${DOC_ID.test(draft.id) ? '' : 'border-red-400'}`}
                      value={draft.id}
                      onChange={(e) => setDraft({ ...draft, id: e.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <select
                      aria-label="Type"
                      className={INPUT}
                      value={draft.kind}
                      onChange={(e) => setDraft({ ...draft, kind: e.target.value as DocKind })}
                    >
                      {(Object.keys(KIND_LABEL) as DocKind[]).map((k) => (
                        <option key={k} value={k}>
                          {KIND_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      aria-label="Upload as"
                      className={`${INPUT} w-full`}
                      value={draft.fileName}
                      onChange={(e) => setDraft({ ...draft, fileName: e.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      aria-label="Tags"
                      className={`${INPUT} w-full`}
                      value={draft.tags}
                      onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
                    />
                  </td>
                  <td className={`${CELL} whitespace-nowrap text-slate-500`}>{formatDate(d.updatedAt)}</td>
                  <td className="space-x-1 py-2 text-right whitespace-nowrap">
                    <Button
                      small
                      variant="primary"
                      onClick={() => void saveEdit()}
                      disabled={!DOC_ID.test(draft.id.trim()) || !draft.fileName.trim()}
                    >
                      Save
                    </Button>
                    <Button small onClick={() => setDraft(null)}>
                      Cancel
                    </Button>
                  </td>
                </tr>
              ) : (
                <tr key={d.id} className="border-b border-slate-100">
                  <td className={`${CELL} font-mono`}>{d.id}</td>
                  <td className={`${CELL} whitespace-nowrap`}>{KIND_LABEL[d.kind]}</td>
                  <td className={`${CELL} break-all`}>{d.fileName}</td>
                  <td className={CELL}>{d.tags.join(', ')}</td>
                  <td className={`${CELL} whitespace-nowrap text-slate-500`}>{formatDate(d.updatedAt)}</td>
                  <td className="space-x-1 py-2 text-right whitespace-nowrap">
                    <Button small onClick={() => startEdit(d)} disabled={draft !== null}>
                      Edit
                    </Button>
                    <Button small onClick={() => void togglePreview(d.id)}>
                      {preview?.id === d.id ? 'Hide text' : 'Text'}
                    </Button>
                    <Button small onClick={() => void download(d.id)}>
                      Download
                    </Button>
                    <Button small variant="danger" onClick={() => void remove(d.id)} disabled={draft !== null}>
                      Delete
                    </Button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}

      {preview && (
        <div className="rounded-md bg-slate-50 p-3">
          <p className="mb-2 text-slate-500">
            Extracted text of <span className="font-mono">{preview.id}</span> ({preview.text.length.toLocaleString()}{' '}
            characters)
          </p>
          <pre className="max-h-80 overflow-auto font-mono text-xs whitespace-pre-wrap">
            {preview.text
              ? preview.text.slice(0, PREVIEW_CHARS) + (preview.text.length > PREVIEW_CHARS ? '\n…' : '')
              : '(no text extracted)'}
          </pre>
        </div>
      )}
    </Section>
  );
}
