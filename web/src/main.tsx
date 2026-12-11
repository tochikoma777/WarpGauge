import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import { formatCi, formatMs, shortHash } from "./format";
import "./styles.css";

type Run = {
  run_id: string;
  record_hash: string;
  impl_id: string;
  adapter_version: string;
  status: string;
  started_at: string;
  dtype: string | null;
  shape_id: string | null;
  component: string | null;
  visibility: string;
};

type View = {
  view_id: string;
  value: number | null;
  status: string;
  reason: string | null;
  round_count: number;
  sample_count: number;
  dispersion: { iqr: number; mad: number; std: number } | null;
  confidence_interval: { lower: number; upper: number } | null;
  source_record_hashes: string[];
  extensions: { impl_id: string };
};

type Environment = {
  gpu: string | null;
  driver: string | null;
  pytorch: string | null;
  triton: string | null;
  sm: string | null;
};

const query = "?include_private=true";

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${path}${query}`);
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

export default function App() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [views, setViews] = useState<View[]>([]);
  const [environment, setEnvironment] = useState<Environment | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      getJson<{ runs: Run[] }>("/runs"),
      getJson<{ views: View[] }>("/views"),
      getJson<Environment>("/environment").catch(() => null),
    ])
      .then(([runPayload, viewPayload, env]) => {
        setRuns(runPayload.runs);
        setViews(viewPayload.views);
        setEnvironment(env);
      })
      .catch((reason: Error) => setError(reason.message));
  }, []);

  const viewByImpl = useMemo(() => {
    const mapping = new Map<string, View>();
    for (const view of views) {
      mapping.set(view.extensions.impl_id, view);
    }
    return mapping;
  }, [views]);

  const watermark = useMemo(() => {
    const first = runs[0];
    const parts = [
      environment?.gpu ?? "GPU 未记录",
      environment?.driver ? `driver ${environment.driver}` : "driver 未记录",
      first?.shape_id ? `shape ${first.shape_id}` : "shape 未记录",
      first?.dtype ? `dtype ${first.dtype}` : "dtype 未记录",
      "attention_warm_v1",
      "本地私有模式",
    ];
    return parts.join(" · ");
  }, [runs, environment]);

  return (
    <main>
      <header>
        <h1>WarpGauge · Attention 最小端到端</h1>
        <p className="watermark">{watermark}</p>
        <p className="note">
          图表与表格均读取同一条 RunRecord；失败记录保留并可见，不使用演示数据。
        </p>
      </header>

      {error ? <p className="error">读取失败：{error}</p> : null}

      {runs.length === 0 && !error ? (
        <p className="empty">暂无运行记录：先执行 warp-gauge run。</p>
      ) : null}

      <section>
        <h2>实现对比（{runs.length} 条运行）</h2>
        <table>
          <thead>
            <tr>
              <th>实现</th>
              <th>状态</th>
              <th>中位延迟</th>
              <th>IQR</th>
              <th>95% CI</th>
              <th>轮数 / 样本</th>
              <th>record_hash</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => {
              const view = viewByImpl.get(run.impl_id);
              const failed = run.status !== "succeeded";
              return (
                <tr key={run.run_id} className={failed ? "failed" : undefined}>
                  <td>
                    <strong>{run.adapter_version}</strong>
                    <div className="sub">{shortHash(run.impl_id)}</div>
                  </td>
                  <td className={failed ? "bad" : "good"}>{run.status}</td>
                  <td>{formatMs(view?.value)}</td>
                  <td>{view?.dispersion ? view.dispersion.iqr.toFixed(4) : "—"}</td>
                  <td>{formatCi(view?.confidence_interval)}</td>
                  <td>
                    {view ? `${view.round_count} / ${view.sample_count}` : "—"}
                  </td>
                  <td className="mono">{shortHash(run.record_hash)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section>
        <h2>测量血缘</h2>
        <ul>
          {runs.map((run) => {
            const view = viewByImpl.get(run.impl_id);
            return (
              <li key={run.run_id}>
                <span className="mono">{run.run_id}</span>
                {view
                  ? ` → view ${shortHash(view.view_id)} ← ${view.source_record_hashes.length} 条来源记录`
                  : " → view —"}
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
