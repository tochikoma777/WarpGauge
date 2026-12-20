import { useEffect, useMemo, useRef, useState } from "react";

import { errorMessage, fetchPrivateJson } from "./api";
import { copyText } from "./clipboard";
import RevisionExperiment from "./RevisionExperiment";
import {
  clearDraft,
  draftKey,
  loadDraft,
  saveDraft,
} from "./sourceDrafts";
import { tokenizeSource } from "./syntaxHighlight";
import type { SourceEntry, SourceFileContent } from "./types";

const KIND_LABELS: Record<string, string> = {
  builtin: "内置 Adapter",
  local_cuda: "本地 CUDA",
  external: "外部快照",
};

function HighlightedCode({
  code,
  language,
  path,
}: {
  code: string;
  language: string;
  path: string;
}) {
  const tokens = useMemo(
    () => tokenizeSource(code, language, path),
    [code, language, path],
  );
  return (
    <>
      {tokens.map((token, index) =>
        token.kind === "plain" ? (
          token.text
        ) : (
          <span key={index} className={`tok-${token.kind}`}>
            {token.text}
          </span>
        ),
      )}
    </>
  );
}

export default function SourceWorkbench({
  component,
}: {
  component: string;
}) {
  const [sources, setSources] = useState<SourceEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [selectedImplId, setSelectedImplId] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileState, setFileState] = useState<SourceFileContent | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileReload, setFileReload] = useState(0);
  const [baseline, setBaseline] = useState("");
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [activeDraftKey, setActiveDraftKey] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const highlightRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchPrivateJson<{ sources: SourceEntry[] }>(
      `/sources?component=${encodeURIComponent(component)}`,
    )
      .then((payload) => {
        if (!active) return;
        setSources(Array.isArray(payload?.sources) ? payload.sources : []);
      })
      .catch((reason) => {
        if (!active) return;
        setSources([]);
        setError(errorMessage(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [component, reload]);

  useEffect(() => {
    setSelectedImplId(null);
    setSelectedPath(null);
    setFileState(null);
    setFileError(null);
    setDraftStatus(null);
    setCopyStatus(null);
  }, [component]);

  useEffect(() => {
    if (sources.length === 0) {
      setSelectedImplId(null);
      return;
    }
    if (
      !selectedImplId ||
      !sources.some((item) => item.impl_id === selectedImplId)
    ) {
      setSelectedImplId(sources[0].impl_id);
      setSelectedPath(null);
    }
  }, [sources, selectedImplId]);

  const selectedSource = useMemo(
    () => sources.find((item) => item.impl_id === selectedImplId) ?? null,
    [selectedImplId, sources],
  );

  useEffect(() => {
    if (!selectedSource) {
      setSelectedPath(null);
      return;
    }
    if (
      !selectedPath ||
      !selectedSource.files.some((file) => file.path === selectedPath)
    ) {
      setSelectedPath(selectedSource.files[0]?.path ?? null);
    }
  }, [selectedPath, selectedSource]);

  useEffect(() => {
    if (!selectedSource || !selectedSource.available || !selectedPath) {
      setFileState(null);
      setFileError(null);
      setFileLoading(false);
      setBaseline("");
      setContent("");
      setDirty(false);
      setActiveDraftKey(null);
      return;
    }
    let active = true;
    setFileLoading(true);
    setFileError(null);
    fetchPrivateJson<SourceFileContent>(
      `/sources/${selectedSource.impl_id}/file?path=${encodeURIComponent(selectedPath)}`,
    )
      .then((payload) => {
        if (!active) return;
        setFileState(payload);
        if (payload.available && typeof payload.content === "string") {
          const key = draftKey(
            component,
            selectedSource.impl_id,
            payload.path,
            payload.sha256 ?? "",
          );
          const stored = loadDraft(key);
          const draft =
            stored && stored.baseline_sha256 === (payload.sha256 ?? "")
              ? stored.content
              : null;
          const base = payload.content;
          setBaseline(base);
          setActiveDraftKey(key);
          if (draft !== null && draft !== base) {
            setContent(draft);
            setDirty(true);
            setDraftStatus("已恢复浏览器本地草稿");
          } else {
            setContent(base);
            setDirty(false);
            setDraftStatus(null);
          }
        } else {
          setBaseline("");
          setContent("");
          setDirty(false);
          setActiveDraftKey(null);
          setDraftStatus(null);
        }
      })
      .catch((reason) => {
        if (!active) return;
        setFileState(null);
        setFileError(errorMessage(reason));
      })
      .finally(() => {
        if (active) setFileLoading(false);
      });
    return () => {
      active = false;
    };
  }, [component, fileReload, selectedPath, selectedSource]);

  useEffect(() => {
    if (!dirty || typeof window === "undefined") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const editable = Boolean(fileState?.available && fileState.editable);

  const updateContent = (next: string) => {
    setContent(next);
    const nextDirty = next !== baseline;
    setDirty(nextDirty);
    if (!editable || !activeDraftKey) return;
    if (!nextDirty) {
      clearDraft(activeDraftKey);
      setDraftStatus("已恢复基线");
      return;
    }
    const saved = saveDraft(activeDraftKey, next, fileState?.sha256 ?? "");
    setDraftStatus(saved ? "已存浏览器本地" : "本地存储不可用，仅保留当前页面");
  };

  const resetToBaseline = () => {
    setContent(baseline);
    setDirty(false);
    if (activeDraftKey) clearDraft(activeDraftKey);
    setDraftStatus("已重置为基线");
  };

  const copyCurrent = async () => {
    const ok = await copyText(content);
    setCopyStatus(ok ? "已复制" : "复制失败");
  };

  const syncScroll = (node: HTMLTextAreaElement) => {
    const highlight = highlightRef.current;
    if (!highlight) return;
    highlight.scrollTop = node.scrollTop;
    highlight.scrollLeft = node.scrollLeft;
  };

  return (
    <section
      id="sources"
      className="panel source-workbench"
      aria-busy={loading || fileLoading}
      data-testid="source-workbench"
    >
      <div className="section-head">
        <h2>源码</h2>
        <span className="section-chip">
          {loading ? "读取中" : `${sources.length} 个实现`}
        </span>
      </div>
      {error ? (
        <div className="banner error" role="alert" data-testid="source-error">
          读取源码失败：{error}{" "}
          <button
            type="button"
            className="link-button"
            data-testid="retry-sources"
            onClick={() => setReload((value) => value + 1)}
          >
            重试
          </button>
        </div>
      ) : loading ? (
        <p className="loading-state" role="status" aria-live="polite" data-testid="source-loading">
          正在读取源码…
        </p>
      ) : sources.length === 0 ? (
        <p className="empty" data-testid="source-empty">
          当前组件暂无已登记源码
        </p>
      ) : (
        <>
          <div className="source-selectors">
            <label className="control-field">
              <span>实现</span>
              <select
                data-testid="source-impl-select"
                value={selectedImplId ?? ""}
                onChange={(event) => {
                  setSelectedImplId(event.target.value || null);
                  setSelectedPath(null);
                  setFileError(null);
                  setDraftStatus(null);
                  setCopyStatus(null);
                }}
              >
                {sources.map((item) => (
                  <option key={item.impl_id} value={item.impl_id}>
                    {(item.name ?? item.impl_id.slice(0, 10)) +
                      (item.available ? "" : " · 无源码")}
                  </option>
                ))}
              </select>
            </label>
            <label className="control-field">
              <span>文件</span>
              <select
                data-testid="source-file-select"
                value={selectedPath ?? ""}
                disabled={!selectedSource || selectedSource.files.length === 0}
                onChange={(event) => {
                  setSelectedPath(event.target.value || null);
                  setFileError(null);
                  setDraftStatus(null);
                  setCopyStatus(null);
                }}
              >
                {(selectedSource?.files ?? []).map((file) => (
                  <option key={file.path} value={file.path}>
                    {file.path}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {selectedSource ? (
            <div className="source-meta">
              <span className="meta-pill" data-testid="source-kind">
                {KIND_LABELS[selectedSource.source_kind] ??
                  selectedSource.source_kind}
              </span>
              <span className="meta-pill">{selectedSource.visibility}</span>
              {selectedSource.language ? (
                <span className="meta-pill">{selectedSource.language}</span>
              ) : null}
              {selectedSource.truncated ? (
                <span className="note" data-testid="source-truncated">
                  仅显示前 200 个文件
                </span>
              ) : null}
            </div>
          ) : null}
          {selectedSource && !selectedSource.available ? (
            <p className="banner subtle" role="status" data-testid="source-unavailable">
              源码不可用：{selectedSource.reason}
            </p>
          ) : null}
          {selectedSource && selectedSource.available ? (
            <div className="source-file-bar">
              <span className="file-path" data-testid="source-file-path">
                {selectedPath ?? "未选择文件"}
              </span>
              <span className="meta-pill" data-testid="source-file-language">
                {fileState?.language ?? "—"}
              </span>
              <span
                className={`meta-pill ${editable ? "accent" : ""}`}
                data-testid="source-editable-badge"
              >
                {editable ? "可编辑草稿" : "只读"}
              </span>
            </div>
          ) : null}
          {fileError ? (
            <div className="banner error" role="alert" data-testid="source-file-error">
              读取源码失败：{fileError}{" "}
              <button
                type="button"
                className="link-button"
                data-testid="retry-source-file"
                onClick={() => setFileReload((value) => value + 1)}
              >
                重试
              </button>
            </div>
          ) : fileLoading ? (
            <p className="loading-state" role="status" aria-live="polite" data-testid="source-file-loading">
              正在读取文件…
            </p>
          ) : fileState && !fileState.available ? (
            <p className="banner subtle" role="status" data-testid="source-file-unavailable">
              源码不可用：{fileState.reason ?? "原因未记录"}
            </p>
          ) : fileState?.available ? (
            <div className="source-editor-wrap">
              <div className="source-toolbar">
                {editable ? (
                  <>
                    <span className="note" data-testid="source-draft-notice">
                      草稿仅浏览器本地保存，未写回源码
                    </span>
                    <span
                      className={`meta-pill ${dirty ? "warn" : ""}`}
                      data-testid="source-draft-dirty"
                    >
                      {dirty ? "草稿与基线有差异" : "与基线一致"}
                    </span>
                  </>
                ) : (
                  <span className="note">只读</span>
                )}
                <span className="toolbar-spacer" />
                <button
                  type="button"
                  className="ghost-button compact-button"
                  data-testid="source-copy"
                  onClick={() => void copyCurrent()}
                >
                  复制
                </button>
                {editable ? (
                  <button
                    type="button"
                    className="ghost-button compact-button"
                    data-testid="source-reset"
                    onClick={resetToBaseline}
                  >
                    重置
                  </button>
                ) : null}
              </div>
              {copyStatus || draftStatus ? (
                <div className="source-status-row">
                  {copyStatus ? (
                    <span className="note" role="status" aria-live="polite" data-testid="source-copy-status">
                      {copyStatus}
                    </span>
                  ) : null}
                  {draftStatus ? (
                    <span className="note" role="status" aria-live="polite" data-testid="source-draft-status">
                      {draftStatus}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {editable ? (
                <div className="code-editor-frame">
                  <pre
                    ref={highlightRef}
                    aria-hidden="true"
                    className="code-surface source-editor-highlight"
                    data-testid="source-highlight"
                  >
                    <code>
                      <HighlightedCode
                        code={content}
                        language={fileState.language}
                        path={selectedPath ?? ""}
                      />
                    </code>
                  </pre>
                  <textarea
                    className="source-editor"
                    data-testid="source-editor"
                    aria-label={`${selectedPath ?? "源码"} 草稿编辑器`}
                    value={content}
                    spellCheck={false}
                    rows={12}
                    onChange={(event) => updateContent(event.target.value)}
                    onScroll={(event) => syncScroll(event.currentTarget)}
                  />
                </div>
              ) : (
                <div className="code-viewer-frame">
                  <pre className="code-surface source-viewer" data-testid="source-viewer">
                    <code>
                      <HighlightedCode
                        code={content}
                        language={fileState.language}
                        path={selectedPath ?? ""}
                      />
                    </code>
                  </pre>
                </div>
              )}
            </div>
          ) : selectedSource?.available && selectedSource.files.length === 0 ? (
            <p className="empty" data-testid="source-files-empty">
              没有可读取的源码文件
            </p>
          ) : null}
          {editable && selectedSource ? (
            <RevisionExperiment
              component={component}
              implId={selectedSource.impl_id}
              sourcePath={selectedPath}
              content={content}
              editable={editable}
              dirty={dirty}
            />
          ) : null}
        </>
      )}
    </section>
  );
}
