// A job as labd answers it: the members of api/openapi.yaml's Job that the
// Jobs pages read. These give way to the types the web's labd client
// generates from the contract (ticket 143).

export type JobEvent = { time: string; msg: string };

export type TestSpec = { name: string; gui?: boolean };

export type CompareSpec = {
  before: string;
  after: string;
  tier: string;
  macos?: boolean;
  hands?: boolean;
};

export type JobSpec = {
  device: string;
  kernel?: string;
  source?: string;
  build?: string;
  cmdline?: string;
  tests?: TestSpec[];
  boot_timeout_sec?: number;
  crash?: string;
  baseline?: boolean;
  installed_manifest?: string;
  mesa?: object;
  compare?: CompareSpec;
  performance?: { release: string };
};

export type TestResult = {
  name: string;
  passed: boolean;
  exit_code: number;
  seconds: number;
  timed_out?: boolean;
  skipped?: boolean;
  tail?: string;
  files?: string[];
  error?: string;
};

export type KernelEvent = { time: string; kind: string; source: string; line: string };

export type OMTCheck = { id: string; outcome?: string; evidence?: string };

export type OMTResult = {
  tool: string;
  pass: number;
  fail: number;
  skip: number;
  compared_to?: string;
  regressions?: OMTCheck[];
  fixed?: OMTCheck[];
  allowed?: OMTCheck[];
  lab_boot?: OMTCheck[];
  report_id?: string;
  published?: string;
  publish_note?: string;
  // "not published", "published", "hidden" or "deleted": labd says it on
  // every answer that carries a job.
  report_state?: string;
  report_deleted?: { by: string; time: string };
};

export type CompareResult = {
  before: string;
  after: string;
  tier: string;
  regressed: number;
  fixed: number;
  published?: string;
};

export type JobResult = {
  booted: boolean;
  boot_kernel?: string;
  boot_seconds?: number;
  fell_back?: boolean;
  recovery?: string[];
  tests?: TestResult[];
  kernel_events?: KernelEvent[];
  new_error_lines?: string[];
  logs?: string[];
  omt?: OMTResult;
  compare?: CompareResult;
};

export type Job = {
  id: string;
  spec: JobSpec;
  state: string;
  outcome?: string;
  summary?: string;
  created: string;
  updated: string;
  events: JobEvent[] | null;
  result: JobResult;
  canceled?: boolean;
  // Who asked, by handle; empty is the lab itself.
  maintainer?: string;
  under_lease?: boolean;
  without_lease?: boolean;
  retry_of?: string;
};

// What the viewer may do to a job now. Not in api/openapi.yaml yet: no route
// answers it. It is shaped after what page_jobs.go decides with labd's own
// rule (s.may) for its page: CanCancel and Retry.
export type JobActs = { cancel: boolean; retry: boolean };
