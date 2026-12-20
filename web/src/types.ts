export type Visibility = "public" | "private" | "closed";

export type ChartStatus = "available" | "not_available" | "insufficient";

export type Metric = {
  name: string;
  unit: string;
  direction: string;
};

export type Watermark = {
  environment: string;
  env_id: string | null;
  protocol_ids: string[];
  dtypes: string[];
  shape_ids: string[];
  session_count: number;
  date_count: number;
  visibility: string;
};

export type FailurePoint = {
  run_id: string;
  record_hash: string;
  impl_id: string;
  adapter_version: string | null;
  status: string;
  error_summary: { stage: string; code: string; message: string } | null;
  visibility: Visibility;
};

export type ChartSpec<D = Record<string, unknown>> = {
  schema_version: string;
  chart_id: string;
  chart_type: string;
  question: string;
  title: string;
  component: string;
  metric: Metric | null;
  status: ChartStatus;
  reason: string | null;
  watermark: Watermark;
  data: D;
  failure_points: FailurePoint[];
  source_record_hashes: string[];
};

export type FailureRate = { total: number; failed: number; rate: number };

export type ParetoPoint = {
  impl_id: string;
  adapter_version: string | null;
  visibility: Visibility;
  median_ms: number | null;
  correctness: string;
  status: ChartStatus;
  reason: string | null;
  sample_count: number;
  round_count: number;
  failure_rate: FailureRate;
  source_record_hashes: string[];
};

export type DtypeScope = {
  selected: string;
  available: string[];
  primary: string;
  impl_count_selected: number;
  impl_count_total: number;
};

export type ParetoData = {
  dtype: string;
  dtype_scope?: DtypeScope;
  points: ParetoPoint[];
  failure_rates: Record<string, FailureRate>;
};

export type ComparisonSeries = {
  impl_id: string;
  adapter_version: string | null;
  visibility: Visibility;
  median_ms: number | null;
  dispersion: { iqr: number; mad: number; std: number } | null;
  confidence_interval: { lower: number; upper: number } | null;
  round_count: number;
  sample_count: number;
  status: ChartStatus;
  reason: string | null;
  source_record_hashes: string[];
};

export type ComparisonData = {
  dtype: string;
  dtype_scope?: DtypeScope;
  series: ComparisonSeries[];
};

export type HeatmapCell = {
  shape_id: string;
  dtype: string;
  impl_id: string;
  adapter_version: string | null;
  median_ms: number | null;
  status: string;
  reason: string | null;
  sample_count: number;
  failed_count: number;
  total_count: number;
  failure_rate: FailureRate;
  source_record_hashes: string[];
  visibility?: Visibility;
};

export type ShapeDefinition = Record<string, unknown> & { shape_id?: string };

export type HeatmapData = {
  shape_ids: string[];
  dtypes: string[];
  impl_ids: string[];
  cells: HeatmapCell[];
  shape_definitions?: Record<string, ShapeDefinition>;
};

export type LineageEntry = {
  run_id: string;
  record_hash: string;
  impl_id: string;
  adapter_version: string | null;
  status: string;
  started_at: string | null;
  dtype: string;
  shape_id: string;
  visibility: Visibility;
  source_commit: string | null;
  build_artifact_id: string | null;
  env_fingerprint_id: string;
  code_version: string;
  view_id: string;
  view_source_record_hashes: string[];
  error_summary: { stage: string; code: string; message: string } | null;
};

export type LineageData = { entries: LineageEntry[] };

export type SessionMedian = { session: string; date: string; median_ms: number };

export type StabilityMetric = {
  schema_version: string;
  status: "available" | "insufficient";
  reason: string | null;
  session_count: number;
  date_count: number;
  dates: string[];
  sessions: string[];
  impls: string[];
  rank_reversal_rate: number | null;
  spearman: number | null;
  kendall: number | null;
  dispersion: Record<string, { iqr: number; mad: number; std: number }> | null;
  confidence_interval: Record<
    string,
    { level: number; lower: number; upper: number; method: string }
  > | null;
  session_medians: Record<string, SessionMedian[]>;
  source_record_hashes: string[];
};

export type StabilityData = {
  dtype: string;
  dtype_scope?: DtypeScope;
  stability: StabilityMetric;
  visibility: Record<string, Visibility>;
  adapter_versions?: Record<string, string | null>;
};

export type RooflineData = {
  peak_bandwidth: number | null;
  achieved_bandwidth: number | null;
  sol_percent: number | null;
};

export type Run = {
  run_id: string;
  record_hash: string;
  impl_id: string;
  adapter_version: string;
  run_class: string;
  status: string;
  started_at: string;
  dtype: string | null;
  shape_id: string | null;
  component: string | null;
  tool?: string | null;
  parent_run_id?: string | null;
  error_summary?: { stage: string; code: string; message: string } | null;
  visibility: string;
  source_commit?: string | null;
  build_artifact_id?: string | null;
  env_fingerprint_id?: string | null;
  code_version?: string | null;
};

export type ClaimedMetric = {
  name?: string;
  value?: number | string;
  reproduction_status: "unreproduced";
  [key: string]: unknown;
};

export type GateStatus = "pending" | "approved" | "rejected";

export type Candidate = {
  candidate_id: string;
  source_url: string;
  source_type: string;
  fixed_commit: string;
  license: string;
  retrieved_at: string;
  hardware: string;
  dtype: string;
  claimed_metrics: ClaimedMetric[];
  gate_status: GateStatus;
  gate_reason: string | null;
  gate_decided_at: string | null;
  gate_decided_by: string | null;
  visibility: Visibility;
  extensions: Record<string, unknown>;
};

export type BuildArtifact = {
  build_artifact_id: string;
  candidate_id: string;
  impl_id: string;
  source_commit: string | null;
  builder_digest: string;
  created_at: string;
  status: "built" | "failed" | "skipped";
  build_mode: "source" | "binary";
  artifact_hash: string | null;
  reason: string | null;
  visibility: Visibility;
  candidate_gate_status: GateStatus;
  extensions?: Record<string, unknown>;
};

export type BuildLog = {
  build_artifact_id: string;
  filename: string;
  available: boolean;
  reason: string | null;
  content: string | null;
  size_bytes: number;
  truncated: boolean;
  visibility: Visibility | string;
};

export type RuleHit = {
  rule_id: string;
  rule_version: string;
  status: "matched" | "not_matched" | "not_evaluated";
  evidence_refs: string[];
  message: string;
};

export type Diagnosis = {
  diag_id: string;
  run_id: string;
  tool: string;
  version: string;
  window_filter: Record<string, unknown>;
  metrics: Record<string, number | boolean | string | null>;
  rule_hits: RuleHit[];
  attribution: { summary: string; rule_ids?: string[] };
  replay_flags: Record<string, unknown>;
  status: "available" | "not_available";
  reason: string | null;
  impl_id: string;
  adapter_version: string;
  run_class: string;
  run_status: string;
  visibility: string;
  started_at: string;
  record_hash: string;
  parent_run_id: string | null;
};

export type ViewMetric = {
  view_id: string;
  value: number | null;
  status: string;
  reason: string | null;
  round_count: number;
  sample_count: number;
  dispersion: { iqr: number; mad: number; std: number } | null;
  confidence_interval: { lower: number; upper: number } | null;
  source_record_hashes: string[];
  extensions: { impl_id: string; component?: string };
};

export type Environment = {
  gpu: string | null;
  driver: string | null;
  pytorch: string | null;
  triton: string | null;
  sm: string | null;
};

export type CoverageImpl = {
  impl_id: string;
  adapter_version: string | null;
  visibility: Visibility;
  succeeded: number;
  failed: number;
  status: "covered" | "failed_only" | "not_run";
  dtypes: string[];
  shapes: string[];
};

export type CoverageComponent = {
  component: string;
  covered: boolean;
  impl_count: number;
  run_count: number;
  succeeded: number;
  failed: number;
  impls: CoverageImpl[];
};

export type CoverageData = {
  component_count: number;
  covered_count: number;
  impl_count: number;
  components: CoverageComponent[];
};

export type ManifestLicense = {
  spdx_id?: string | null;
  redistribution?: string | null;
  result_publication?: string | null;
  text_ref?: string | null;
};

export type ImplementationManifest = {
  schema_version?: string;
  name?: string;
  component?: string;
  language?: string;
  adapter_version?: string;
  visibility?: Visibility;
  license?: ManifestLicense | null;
  source_url?: string | null;
  source_commit?: string | null;
  build_mode?: string | null;
  build_artifact_id?: string | null;
  dtype_support?: string[];
  shape_constraints?: Record<string, unknown>;
  extensions?: Record<string, unknown>;
  [key: string]: unknown;
};

export type ManifestRecord = {
  impl_id: string;
  manifest: ImplementationManifest;
};

export type SourceFileEntry = {
  path: string;
  size_bytes: number;
  language: string;
  editable: boolean;
  sha256?: string | null;
};

export type SourceEntry = {
  impl_id: string;
  name: string | null;
  component: string | null;
  language: string | null;
  adapter_version: string | null;
  visibility: Visibility | string;
  source_kind: "builtin" | "local_cuda" | "external" | string;
  available: boolean;
  reason: string | null;
  editable: boolean;
  files: SourceFileEntry[];
  truncated: boolean;
};

export type SourceFileContent = {
  impl_id: string;
  path: string;
  language: string;
  editable: boolean;
  available: boolean;
  reason: string | null;
  content: string | null;
  sha256: string | null;
  size_bytes: number;
  truncated: boolean;
  visibility: string;
};

export type RevisionChange = {
  path: string;
  change: string;
  baseline_sha256: string | null;
  new_sha256: string | null;
  unified_diff?: string | null;
};

export type RevisionFile = {
  path: string;
  sha256: string;
  size_bytes: number;
  editable: boolean;
};

export type Revision = {
  schema_version: string;
  revision_id: string;
  content_hash: string;
  source_tree_hash: string;
  impl_id: string;
  baseline_impl_id: string;
  component: string | null;
  name: string | null;
  language: string | null;
  adapter_version: string | null;
  visibility: Visibility | string;
  baseline_visibility?: string;
  baseline_source_tree_hash: string;
  parent_revision_id: string | null;
  created_at: string;
  created_by: string;
  source: string;
  change_count: number;
  changes: RevisionChange[];
  file_count?: number;
  files?: RevisionFile[];
  diff?: RevisionChange[];
  immutable: boolean;
};

export type Recipe = {
  component: string;
  shape_id: string;
  dtype: string;
  seed: number;
  distribution: string;
};

export type SourcePreview = {
  schema_version: string;
  preview_id: string;
  revision_id: string;
  impl_id: string;
  component: string;
  visibility: string;
  recipe: Recipe;
  formal: boolean;
  non_formal: boolean;
  not_recorded: boolean;
  recorded: boolean;
  writes_formal_records: boolean;
  status: "succeeded" | "failed" | "timeout" | "not_available" | string;
  reason: string | null;
  gate_status: string | null;
  build_status: string | null;
  metrics: {
    median_ms: number | null;
    p95_ms: number | null;
    sample_count: number | null;
    round_count: number | null;
  } | null;
  log_excerpt: string | null;
  created_at: string;
  requested_by: string;
};

export type EvaluationEvent = {
  status: string;
  at: string;
  reason?: string;
};

export type HumanLabel = {
  schema_version: string;
  label_id: string;
  evaluation_id: string;
  revision_id: string | null;
  run_id: string | null;
  record_hash: string | null;
  label: string;
  label_display: string;
  labeler: string;
  reason: string;
  created_at: string;
  visibility: string;
};

export type Evaluation = {
  schema_version: string;
  evaluation_id: string;
  revision_id: string;
  impl_id: string | null;
  baseline_impl_id?: string | null;
  revision_content_hash?: string | null;
  revision_source_tree_hash?: string | null;
  parent_revision_id?: string | null;
  component: string | null;
  visibility: string;
  recipe: Recipe;
  approved_by: string;
  requested_by: string;
  approval_note?: string | null;
  status: "pending" | "running" | "succeeded" | "failed" | string;
  stage?: string | null;
  reason?: string | null;
  gate_status: string | null;
  build_status?: string | null;
  candidate_id?: string | null;
  gate_decision_id?: string | null;
  build_artifact_id?: string | null;
  run_id: string | null;
  record_hash: string | null;
  metrics: SourcePreview["metrics"];
  lineage?: Record<string, unknown> | null;
  history: EvaluationEvent[];
  created_at: string;
  updated_at: string;
  label: HumanLabel | null;
  latest_label: HumanLabel | null;
  label_display: string;
  label_status: "labeled" | "pending" | string;
  labels?: HumanLabel[];
};
