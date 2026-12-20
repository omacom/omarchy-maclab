// Written by scripts/contract.mjs from api/openapi.yaml: never by hand. After
// a change to labd's contract, run `pnpm --filter web contract`.

// The contract this was written from: any change to it, a word included,
// asks for this file to be written again.
export const contractSHA256 = "818581baf354399c85f6913cabe1116c098e7ea7d58ae20f077331d50b33fb6f";

// The shapes of labd's answers and of what it reads, by the names of its Go types.
export type Schemas = {
  AgentOutcome: {
    to: string;
    to_sha256: string;
    lab_release?: string;
    outcome: string;
    at: string;
    why?: string;
  };
  AuditEntry: {
    time: string;
    maintainer?: string;
    volunteer_login?: string;
    job?: string;
    account_id?: number;
    action: string;
    refused?: string;
    end?: number;
  };
  AuroraExport: {
    catalogue_version: number;
    chips: ({
      aurora_versions: string[];
      cells: {
        [member: string]: {
          aurora_versions: string[];
          expected: {
            asahi: {
              cell: string;
              note?: string;
              status: string;
              version?: string;
              [member: string]: unknown;
            } | null;
            aurora: {
              evidence?: string;
              status: string;
              version?: string;
              [member: string]: unknown;
            };
            [member: string]: unknown;
          };
          reports: string[];
          state: string;
          tester_machines: {
            [member: string]: number;
          };
          [member: string]: unknown;
        };
      };
      chip: string;
      machines: number;
      models: string[];
      name: string;
      runs: number;
      socs: string[];
      [member: string]: unknown;
    })[];
    features: ({
      id: string;
      layer: string;
      name: string;
      [member: string]: unknown;
    })[];
    generated_at: string;
    license: {
      id: string;
      url: string;
      [member: string]: unknown;
    };
    method: string;
    sources: {
      asahi: {
        title: string;
        url: string;
        [member: string]: unknown;
      };
      aurora: {
        note: string;
        title: string;
        url: string;
        [member: string]: unknown;
      };
      runs: string;
      [member: string]: unknown;
    };
    untested_chips: string[];
    [member: string]: unknown;
  };
  AvailabilityBody: {
    mode: string;
    day?: string[];
    from?: string;
    to?: string;
  };
  AvailabilityDay: {
    value: string;
    label: string;
    checked: boolean;
  };
  AvailabilityEditor: {
    mode: string;
    from: string;
    to: string;
    zone: string;
    mixed_hours: boolean;
    current_schedule: string;
    days: Schemas["AvailabilityDay"][] | null;
  };
  BenchResult: {
    name: string;
    version: string;
    value: number | null;
    unit: string;
    higher_is_better: boolean;
    spread: number;
    seconds: number;
    api?: string;
    note?: string;
  };
  BenchRun: {
    set: string;
    list: string;
    metrics: string[] | null;
    run: number;
  };
  BenchUpload: {
    run: number;
    taken: boolean;
    state?: string;
    results: number;
    already?: number;
    tries: number;
    error?: string;
  };
  Build: {
    id: string;
    kind?: string;
    key: string;
    source: Schemas["Source"];
    device?: string;
    config_sha: string;
    config_name?: string;
    recipe?: string;
    recipe_dir?: string;
    pkgrel?: string;
    files?: Schemas["BuildFile"][];
    state: string;
    stage?: string;
    progress?: number;
    eta_sec?: number;
    release?: string;
    artifact?: string;
    size?: number;
    error?: string;
    builder?: string;
    asked_by?: string;
    asked_by_id?: number;
    by_team?: boolean;
    reused?: boolean;
    created: string;
    started: string;
    updated: string;
    seconds?: number;
    log_lines: number;
  };
  BuildFile: {
    name: string;
    sha256: string;
    size: number;
  };
  Cable: {
    state: string;
    port?: string;
    proved?: boolean;
    since?: string;
    no_hard_reset?: string;
  };
  CandidatePackage: {
    name: string;
    version: string;
    url: string;
    sha256: string;
  };
  CapBody: {
    macs: number;
  };
  CardCommand: {
    line: string;
    what: string;
  };
  CardHands: {
    title: string;
    why: string;
    last_log: string;
    since: string;
    steps: string[] | null;
  };
  CardReport: {
    id: string;
    job: string;
    when: string;
    hidden: boolean;
  };
  ChangedTerms: {
    date: string;
    sha256: string;
  };
  CompareCheck: {
    id: string;
    a: string;
    b: string;
    change: string;
    note?: string;
  };
  CompareHands: {
    waiting?: boolean;
    done?: string;
    by?: string;
    note?: string;
  };
  CompareHandsDone: {
    hands: string;
    job: string;
  };
  CompareOMT: {
    tool?: string;
    pass: number;
    fail: number;
    skip: number;
    status?: {
      [member: string]: string;
    };
  };
  CompareResult: {
    before: string;
    after: string;
    tier: string;
    bench?: string;
    sides: Schemas["CompareSide"][] | null;
    rows?: Schemas["CompareRow"][];
    checks?: Schemas["CompareCheck"][];
    regressed: number;
    fixed: number;
    hands?: Schemas["CompareHands"];
    published?: string;
    published_by?: string;
  };
  CompareRow: {
    name: string;
    unit?: string;
    higher_is_better: boolean;
    a: number | null;
    b: number | null;
    version_a?: string;
    version_b?: string;
    delta_pct: number | null;
    tolerance_pct: number;
    verdict: string;
    note?: string;
    macos?: number;
    macos_delta_pct?: number;
    macos_verdict?: string;
    macos_note?: string;
  };
  CompareSide: {
    side: string;
    set: string;
    boot?: string;
    kernel?: string;
    boot_seconds?: number;
    packages?: Schemas["CandidatePackage"][];
    gpu_firmware?: string;
    sio?: string;
    thunderbolt?: string;
    failed_units?: string[];
    journal?: string;
    bench?: Schemas["BenchResult"][];
    omt?: Schemas["CompareOMT"];
    error?: string;
  };
  CompareSpec: {
    before: string;
    after: string;
    macos?: boolean;
    force_macos?: boolean;
    tier: string;
    hands?: boolean;
    before_set?: Schemas["PackageSet"];
    after_set: Schemas["PackageSet"] | null;
    bench?: string;
    lease_taken?: boolean;
  };
  Configuration: {
    board?: string;
    cpu?: number;
    gpu?: number;
  };
  ConfirmBody: {
    confirm?: boolean;
  };
  CountedRequest: {
    counted: boolean | null;
  };
  DevicePatch: {
    handle?: string;
    replace?: boolean;
    refresh?: boolean;
    label?: string;
    model?: string;
    oob?: Schemas["OOBConfig"];
    no_oob?: boolean;
    volunteer_login?: string;
  };
  DeviceSnapshot: {
    family?: string;
    volunteer?: boolean;
    omt?: boolean;
  };
  DeviceView: {
    effective_recovery_mode?: string;
    recovery_transaction?: string;
    recovery_holder?: string;
    recovery_mode_job?: string;
    id: string;
    name: string;
    label: string;
    model: string;
    volunteer?: boolean;
    oob?: Schemas["OOBConfig"];
    state: string;
    state_reason?: string;
    action?: Schemas["HumanAction"];
    last_seen: string;
    boot_id: string;
    kernel: string;
    cmdline: string;
    known_good?: string;
    facts: Schemas["Facts"];
    health: Schemas["Health"];
    lease?: Schemas["Lease"];
    configuration?: Schemas["Configuration"];
    active_job?: string;
    pending_candidate_job?: string;
    volunteered_by?: string;
    linked_login?: string;
    kind: string;
    volunteer_name?: string;
    volunteer_id?: number;
    contact?: string;
    ntfy_topic?: string;
    ntfy_own_url?: string;
    job_notices?: boolean;
    reboot_warning_off?: boolean;
    snapshot_eligible: boolean;
    window?: Schemas["Settings"];
    window_wanted?: Schemas["WindowWanted"];
    access_level?: string;
    publish?: boolean;
    performance?: boolean;
    machine_id?: string;
    counted?: boolean;
    perf_key?: string;
    device_key?: string;
    update_noticed?: string;
    agent_noticed?: string;
    terms_noticed?: string;
    notice_topic_refused?: string;
    refresh_published?: string;
    terms_sha256?: string;
    terms_accepted?: string;
    site_pause?: Schemas["SitePause"];
    limited?: boolean;
    first_baseline?: Schemas["FirstBaseline"];
    tier: number;
    alive: boolean;
    queued: number;
    screen_at: string;
    cable?: Schemas["Cable"];
    volunteer_handle?: string;
    arrival?: string;
    lab_agent?: string;
    terms_waiting?: boolean;
    mac_handle?: Schemas["MacHandle"];
    sign_in?: string;
  };
  DeviceWithEvents: {
    effective_recovery_mode?: string;
    recovery_transaction?: string;
    recovery_holder?: string;
    recovery_mode_job?: string;
    id: string;
    name: string;
    label: string;
    model: string;
    volunteer?: boolean;
    oob?: Schemas["OOBConfig"];
    state: string;
    state_reason?: string;
    action?: Schemas["HumanAction"];
    last_seen: string;
    boot_id: string;
    kernel: string;
    cmdline: string;
    known_good?: string;
    facts: Schemas["Facts"];
    health: Schemas["Health"];
    lease?: Schemas["Lease"];
    configuration?: Schemas["Configuration"];
    active_job?: string;
    pending_candidate_job?: string;
    volunteered_by?: string;
    linked_login?: string;
    kind: string;
    volunteer_name?: string;
    volunteer_id?: number;
    contact?: string;
    ntfy_topic?: string;
    ntfy_own_url?: string;
    job_notices?: boolean;
    reboot_warning_off?: boolean;
    snapshot_eligible: boolean;
    window?: Schemas["Settings"];
    window_wanted?: Schemas["WindowWanted"];
    access_level?: string;
    publish?: boolean;
    performance?: boolean;
    machine_id?: string;
    counted?: boolean;
    perf_key?: string;
    device_key?: string;
    update_noticed?: string;
    agent_noticed?: string;
    terms_noticed?: string;
    notice_topic_refused?: string;
    refresh_published?: string;
    terms_sha256?: string;
    terms_accepted?: string;
    site_pause?: Schemas["SitePause"];
    limited?: boolean;
    first_baseline?: Schemas["FirstBaseline"];
    tier: number;
    alive: boolean;
    queued: number;
    screen_at: string;
    cable?: Schemas["Cable"];
    volunteer_handle?: string;
    arrival?: string;
    lab_agent?: string;
    terms_waiting?: boolean;
    mac_handle?: Schemas["MacHandle"];
    sign_in?: string;
    recent_events: Schemas["KernelEvent"][] | null;
  };
  ExecEvent: {
    time: string;
    mac: string;
    account_id?: number;
    handle: string;
    command: string;
    state: string;
    exit_code?: number;
    seconds?: number;
    why?: string;
    without_lease?: boolean;
  };
  Facts: {
    hostname: string;
    machine: string;
    dt_model: string;
    compatible?: string[];
    bootloader: string;
    initramfs: string;
    watchdog: boolean;
    watchdog_armed: boolean;
    panic_timeout: number;
    gui_user?: string;
    agent_version: string;
    agent_sha256?: string;
    agent_outcome?: Schemas["AgentOutcome"];
    lab_release?: string;
    mesa_staged?: boolean;
    mesa_official?: boolean;
    preflight_ok: boolean;
    problems?: string[];
    warnings?: string[];
    stack?: {
      [member: string]: string;
    };
  };
  FirstBaseline: {
    job?: string;
    outcome?: string;
  };
  ForgetRequest: {
    account_id: number;
    handle: string;
    asked: string;
    by: string;
    maintainer: boolean;
    sentence: string;
    why: string;
  };
  FormAsked: {
    confirm: string;
  };
  FormDone: {
    done: boolean;
  };
  GateExclusion: {
    by: string;
    reason: string;
    time: string;
  };
  HandsRow: {
    name: string;
    why: string;
  };
  Health: {
    uptime: number;
    system_state: string;
    tainted: number;
    job_tag?: string;
    on_battery?: boolean;
    power?: Schemas["Power"];
  };
  HumanAction: {
    title: string;
    steps: string[] | null;
    why: string;
    last_log?: string;
    since: string;
  };
  IdentityCheck: {
    phase: string;
    device: string;
    kernel: string;
    entry_path?: string;
    packages?: string[];
  };
  InstalledResult: {
    release: string;
    manifest_sha256: string;
    installer_entry_sha256: string;
    before?: Schemas["TestResult"];
    verdicts: {
      [member: string]: string;
    } | null;
    omt?: string;
    dmesg?: string;
    kernel_log_fatal?: string[];
    evidence?: string[];
    frozen_copy?: string;
  };
  Job: {
    effective_recovery_mode?: string;
    id: string;
    spec: Schemas["JobSpec"];
    state: string;
    outcome?: string;
    summary?: string;
    created: string;
    updated: string;
    events: Schemas["JobEvent"][] | null;
    result: Schemas["JobResult"];
    canceled?: boolean;
    maintainer?: string;
    account_id?: number;
    under_lease?: boolean;
    without_lease?: boolean;
    device_id?: string;
    retry_of?: string;
    device_at_submit?: Schemas["DeviceSnapshot"];
    gate_exclusion?: Schemas["GateExclusion"];
  };
  JobEvent: {
    time: string;
    msg: string;
  };
  JobResult: {
    booted: boolean;
    boot_kernel?: string;
    boot_cmdline?: string;
    boot_seconds?: number;
    fell_back?: boolean;
    recovery?: string[];
    tests?: Schemas["TestResult"][];
    kernel_events?: Schemas["KernelEvent"][];
    new_error_lines?: string[];
    logs?: string[];
    omt?: Schemas["OMTResult"];
    installed?: Schemas["InstalledResult"];
    mesa?: Schemas["MesaResult"];
    compare?: Schemas["CompareResult"];
    performance?: Schemas["PerformanceResult"];
  };
  JobSpec: {
    recovery_transaction?: string;
    recovery_mode?: string;
    device: string;
    kernel?: string;
    source?: string;
    config?: string;
    build?: string;
    cmdline?: string;
    cmdline_base?: string;
    cmdline_strip?: string[];
    verbose_boot?: boolean;
    tests?: Schemas["TestSpec"][];
    boot_timeout_sec?: number;
    crash?: string;
    baseline?: boolean;
    holder?: string;
    publish?: boolean;
    omt_allow?: string[];
    installed_manifest?: string;
    mesa?: Schemas["MesaSpec"];
    macos?: Schemas["MacOSJobSpec"];
    compare?: Schemas["CompareSpec"];
    performance?: Schemas["PerformanceSpec"];
  };
  KernelEvent: {
    time: string;
    kind: string;
    source: string;
    boot_id?: string;
    line: string;
  };
  Lease: {
    holder: string;
    maintainer?: string;
    by?: string;
    account_id?: number;
    expires: string;
    job?: string;
    extended?: boolean;
    warning?: string;
  };
  LeaseEvent: {
    time: string;
    mac: string;
    event: string;
    account_id?: number;
    handle: string;
    holder?: string;
    until: string;
    by_id?: number;
    by?: string;
    why?: string;
  };
  LeaseRequest: {
    holder: string;
    ttl_sec: number;
  };
  LeftMac: {
    name: string;
    when: string;
    who: string;
  };
  MacCard: {
    name: string;
    configuration: string;
    state: string;
    reason: string;
    hands: Schemas["CardHands"] | null;
    schedule: string;
    zone: string;
    window: string;
    rules: string[] | null;
    has_always: boolean;
    pending: string;
    availability: Schemas["AvailabilityEditor"] | null;
    paused_here: boolean;
    limited: boolean;
    access_level: string;
    publishing: boolean;
    performance: boolean;
    eligible: boolean;
    topic: string;
    topic_refused: string;
    job_notices: boolean;
    holder: string;
    holder_kind: string;
    holder_class: string;
    until: string;
    agent: string;
    lab_agent: string;
    update_line: string;
    agent_change: string;
    macos: string;
    macos_wait: string;
    jobs: Schemas["MacJobRow"][] | null;
    reports: Schemas["CardReport"][] | null;
    record: Schemas["RecordShownLine"][] | null;
    audit: Schemas["RecordShownLine"][] | null;
    exec: Schemas["RecordShownLine"][] | null;
    commands: Schemas["CardCommand"][] | null;
    leave_sentence: string;
  };
  MacHandle: {
    handle?: string;
    state: string;
    words: string;
  };
  MacJobRow: {
    id: string;
    what: string;
    by: string;
    state: string;
    state_class: string;
    when: string;
  };
  MacMenu: {
    live: boolean;
    reset: boolean;
    reset_why: string;
    reset_sentence: string;
    cancel_job: string;
    cancel_sentence: string;
  };
  MacOSArtifact: {
    name: string;
    sha256: string;
  };
  MacOSJobSpec: {
    run: string;
  };
  MacOSLine: {
    line: string;
    expires: string;
  };
  MacOSRun: {
    id: string;
    mac: string;
    tier: string;
    set?: string;
    metrics?: string[];
    perf_run?: number;
    version?: string;
    build?: string;
    boot?: string;
    attended?: boolean;
    told?: string;
    expires?: string;
    at_mac?: string;
    at_mac_by?: string;
    job?: string;
    state: string;
    artifacts?: Schemas["MacOSArtifact"][];
    queued: string;
    started?: string;
    deadline?: string;
    done?: string;
    results?: Schemas["BenchResult"][];
    error?: string;
  };
  MacOSSide: {
    mac: string;
    enrolled: boolean;
    attendance: string;
    said?: string;
    version?: string;
    build?: string;
  };
  MacRow: {
    name: string;
    kind: string;
    volunteer: string;
    cable: string;
    no_hard_reset: string;
    configuration: string;
    state: string;
    state_class: string;
    old_agent: string;
    lab_agent: string;
    holder: string;
    holder_kind: string;
    holder_class: string;
    until: string;
    can_lease: boolean;
    mine: boolean;
    why: string;
    warning: string;
    board: string;
    picture: string;
    menu: Schemas["MacMenu"];
    handle: Schemas["MacHandle"] | null;
  };
  MacSignIn: {
    id: string;
    url?: string;
    expires: string;
    state: string;
    message?: string;
    handle?: string;
    verified?: boolean;
  };
  MacsRow: {
    row: string;
    slots: Schemas["MacsSlot"][] | null;
  };
  MacsShown: {
    rows: Schemas["MacsRow"][] | null;
    needs_hands: Schemas["HandsRow"][] | null;
    empty: string;
  };
  MacsSlot: {
    chip: string;
    made: boolean;
    wide: boolean;
    macs: Schemas["MacRow"][] | null;
  };
  MarkBody: {
    handle: string;
    as: string;
  };
  MatrixExport: {
    agreement: string;
    catalogue_version: number;
    features: ({
      id: string;
      layer: string;
      name: string;
      [member: string]: unknown;
    })[];
    filters?: {
      [member: string]: string;
    };
    generated_at: string;
    group?: string;
    license: {
      id: string;
      url: string;
      [member: string]: unknown;
    };
    rows: ({
      board: string;
      build: {
        candidate_set?: string;
        candidate_set_source?: string;
        commit?: string;
        id: string;
        image?: {
          [member: string]: string;
        };
        label: string;
        linux_aurora?: string;
        omarchy_mac_boot?: string;
        stamp?: string;
        tool_version: string;
        words: string;
        [member: string]: unknown;
      } | null;
      cells: {
        [member: string]: {
          hidden?: boolean;
          kernels?: string[];
          last_tested_at?: string | null;
          machines: {
            [member: string]: number;
          };
          state: string | null;
          tentative: string;
          tester_machines: {
            [member: string]: number;
          };
          [member: string]: unknown;
        };
      };
      chip: string;
      model: string;
      releases?: string[];
      reports: number;
      soc: string;
      stack: string;
      version: string | null;
      [member: string]: unknown;
    })[];
    runs?: number;
    [member: string]: unknown;
  };
  MesaOfficialResult: {
    status: string;
    native_invocations: number;
    signature_verified: boolean;
    report_sha256: string;
    seal_sha256: string;
    source_commit: string;
    archive_sha256: string;
    report_path: string;
    seal_path: string;
  };
  MesaPackage: {
    name: string;
    sha256: string;
  };
  MesaResult: {
    official?: Schemas["MesaOfficialResult"];
    job: string;
    boot_id: string;
    kernel: string;
    manifest_sha256: string;
    cleanup_verified: boolean;
    simulated?: boolean;
    evidence?: {
      [member: string]: unknown;
    };
    mode: string;
    semantics: string;
    packages: Schemas["MesaPackage"][] | null;
    provider?: {
      [member: string]: string;
    };
    verdict: string;
  };
  MesaSpec: {
    official_gpu?: boolean;
    signing_public_sha256?: string;
    signing_state_home?: string;
    mode: string;
    packages: Schemas["MesaPackage"][] | null;
    build?: string;
  };
  MyMacs: {
    terms: Schemas["ChangedTerms"] | null;
    leave: boolean;
    lends: number;
    cap: number;
    at_cap: boolean;
    cards: Schemas["MacCard"][] | null;
    left: Schemas["LeftMac"][] | null;
  };
  OMTCheck: {
    id: string;
    outcome?: string;
    evidence?: string;
  };
  OMTResult: {
    not_compared?: string[];
    report: string;
    tool: string;
    catalogue: number;
    kernel: string;
    known_good: boolean;
    pass: number;
    fail: number;
    skip: number;
    fails?: Schemas["OMTCheck"][];
    regressions?: Schemas["OMTCheck"][];
    fixed?: Schemas["OMTCheck"][];
    lab_boot?: Schemas["OMTCheck"][];
    allowed?: Schemas["OMTCheck"][];
    compared_to?: string;
    baseline_job?: string;
    published?: string;
    publish_note?: string;
    reference?: string;
    report_id?: string;
    report_state?: string;
    report_deleted?: Schemas["ReportDeleted"];
    report_sha256?: string;
  };
  OOBConfig: {
    driver: string;
    url: string;
    token?: string;
  };
  PackageSet: {
    name: string;
    created_by: string;
    created: string;
    captured_from?: string;
    release?: string;
    manifest_sha256?: string;
    items: Schemas["SetItem"][] | null;
  };
  PauseBody: {
    until?: string;
    confirm?: boolean;
  };
  PayloadFile: {
    name: string;
    sha256: string;
  };
  PendingLabSignIn: {
    mac: string;
    account: string;
    replace?: boolean;
    expires: string;
  };
  PeopleRequest: {
    account_id: number;
    handle: string;
    model: string;
    note: string;
    contact: string;
    asked: string;
  };
  PeopleShown: {
    requests: Schemas["PeopleRequest"][] | null;
    forgets: Schemas["ForgetRequest"][] | null;
    people: Schemas["PersonShown"][] | null;
    record: Schemas["RecordShownLine"][] | null;
  };
  PerfCoverage: {
    measured: number;
    rows: number;
  };
  PerfExcluded: {
    metric: string;
    capacity?: number;
    reason: string;
  };
  PerfExport: {
    license: Schemas["PerfLicense"];
    generated_at: string;
    set: string;
    release: Schemas["PerfExportRelease"] | null;
    volunteers: boolean;
    configurations: Schemas["PerfExportConfig"][] | null;
  };
  PerfExportAdded: {
    metric: string;
    category: string;
    unit: string;
    higher_is_better: boolean;
    adds: string[] | null;
    macs: number;
    omarchy: number | null;
    macos: number | null;
    ratio: number | null;
    reason: string | null;
  };
  PerfExportCategory: {
    name: string;
    figure: number | null;
    coverage: Schemas["PerfCoverage"];
    excluded: Schemas["PerfExcluded"][] | null;
  };
  PerfExportComparison: {
    volunteer: boolean;
    macos_version: string;
    macos_build: string;
    macs_paired: number;
    coverage: Schemas["PerfCoverage"];
    overall: number | null;
    categories: Schemas["PerfExportCategory"][] | null;
    metrics: Schemas["PerfExportMetric"][] | null;
  };
  PerfExportConfig: {
    board: string;
    name: string;
    chip: string;
    cpu_cores: number;
    gpu_cores: number;
    headline: Schemas["PerfExportComparison"] | null;
    volunteers?: Schemas["PerfExportComparison"];
    added?: Schemas["PerfExportAdded"][];
  };
  PerfExportMetric: {
    metric: string;
    category: string;
    unit: string;
    higher_is_better: boolean;
    capacity?: number;
    macs: number;
    omarchy: number | null;
    macos: number | null;
    ratio: number | null;
    reason: string | null;
  };
  PerfExportRelease: {
    kernel: string;
    verdict: string;
  };
  PerfLicense: {
    id: string;
    url: string;
  };
  PerformanceResult: {
    run?: number;
    attempt?: number;
    state?: string;
    kernel?: string;
    booted?: {
      [member: string]: string;
    };
    error?: string;
  };
  PerformanceSpec: {
    release: string;
    manifest_sha256: string;
    kernel: string;
    packages: Schemas["PackageSet"] | null;
    bench: string;
    list: string;
    metrics: string[] | null;
    adds?: string[];
    rerun?: boolean;
    lease_taken?: boolean;
  };
  PersonMacSignIn: {
    id: number;
    model: string;
    since: string;
    reports: string;
  };
  PersonOpened: {
    account_id: number;
    handle: string;
    kind: string;
    you: boolean;
    twin: boolean;
    macs: string[] | null;
    leases: string[] | null;
    signed_in: number;
    counted: boolean;
    leave_no_mac: boolean;
    last_seen: string;
    lend: boolean;
    blocked_at: string;
    blocked_by: string;
    blocked_reason: string;
    may_block: boolean;
    block_sentence: string;
    leaves_team: string;
    tokens: Schemas["PersonToken"][] | null;
    macs_signed_in: Schemas["PersonMacSignIn"][] | null;
    end_all: string;
    forget: string;
    forget_why: string;
    record: Schemas["RecordShownLine"][] | null;
    lease_record: Schemas["RecordShownLine"][] | null;
    lends: number;
    cap: number;
    join_command: string;
  };
  PersonShown: {
    account_id: number;
    handle: string;
    kind: string;
    you: boolean;
    twin: boolean;
    macs: string[] | null;
    leases: string[] | null;
    signed_in: number;
    counted: boolean;
    leave_no_mac: boolean;
    last_seen: string;
  };
  PersonToken: {
    id: number;
    name: string;
    expired: boolean;
    expires: string;
    last_used: string;
    address: string;
  };
  Power: {
    battery_percent?: number;
    battery_power_uw?: number;
    input_power_limit_uw?: number;
    draining?: boolean;
  };
  PromoteReq: {
    device: string;
    job: string;
    confirm?: boolean;
  };
  PromotionAsked: {
    confirm: string;
    warnings: string[] | null;
  };
  PromotionDone: {
    job: string;
    known_good: string;
    log: string;
    promoted: string;
    warnings: string[] | null;
  };
  PublishedReport: {
    report_url: string;
  };
  ReasonBody: {
    reason?: string;
    confirm?: boolean;
  };
  RecordShownLine: {
    when: string;
    line: string;
  };
  Release: {
    name: string;
    frozen_by: string;
    frozen_by_id?: number;
    frozen_at: string;
    manifest_sha256: string;
    approved_by?: string[];
    kernel: string;
    packages: Schemas["ReleasePackage"][] | null;
    macs: Schemas["ReleaseMac"][] | null;
    state: string;
    state_at?: string;
    configurations: number;
    configurations_passed: number;
    promoted: number;
    warnings?: string[];
    verdicts?: Schemas["ReleaseVerdict"][];
  };
  ReleaseAnswer: {
    confirm?: string;
    warnings?: string[];
    release?: Schemas["Release"];
  };
  ReleaseMac: {
    mac: string;
    device_id?: string;
    board: string;
    configuration: string;
    entry_frozen_by?: string;
    entry_frozen_at?: string;
    runs: number;
    latest_run?: string;
    latest_outcome?: string;
    passed_run?: string;
    promoted?: Schemas["ReleasePromotion"];
  };
  ReleasePackage: {
    name: string;
    version: string;
  };
  ReleasePromotion: {
    time: string;
    mac: string;
    job: string;
    kernel: string;
    account_id?: number;
    handle: string;
    mark?: string;
  };
  ReleaseVerdict: {
    time: string;
    state: string;
    note: string;
    account_id?: number;
    handle: string;
    warnings?: string[];
  };
  ReportArrived: {
    job: string;
    asked: string;
    mac: string;
    queued: string;
  };
  ReportDeleted: {
    by: string;
    account_id?: number;
    time: string;
  };
  ReportListed: {
    id: string;
    uploaded: string;
    model: string;
    label: string;
    build: string;
    verified: boolean;
    mac_handle: Schemas["MacHandle"] | null;
    hidden: boolean;
    arrived: Schemas["ReportArrived"] | null;
  };
  ReportShown: {
    build?: {
      candidate_set?: string;
      candidate_set_source?: string;
      commit?: string;
      id: string;
      image?: {
        [member: string]: string;
      };
      label: string;
      linux_aurora?: string;
      omarchy_mac_boot?: string;
      stamp?: string;
      tool_version: string;
      words: string;
      [member: string]: unknown;
    };
    by_lab: boolean;
    hidden: boolean;
    id: string;
    mac_handle: string | null;
    mac_handle_state: string;
    report: {
      [member: string]: unknown;
    };
    uploaded_at: string;
    url: string;
    verified: boolean;
    [member: string]: unknown;
  };
  ReportsExport: {
    catalogue_version: number;
    filters?: {
      [member: string]: string;
    };
    generated_at: string;
    license: {
      id: string;
      url: string;
      [member: string]: unknown;
    };
    reports: ({
      build?: {
        candidate_set?: string;
        candidate_set_source?: string;
        commit?: string;
        id: string;
        image?: {
          [member: string]: string;
        };
        label: string;
        linux_aurora?: string;
        omarchy_mac_boot?: string;
        stamp?: string;
        tool_version: string;
        words: string;
        [member: string]: unknown;
      };
      id: string;
      mac_handle: string | null;
      mac_handle_state: string;
      report: {
        [member: string]: unknown;
      };
      uploaded_at: string;
      url: string;
      [member: string]: unknown;
    })[];
    [member: string]: unknown;
  };
  ScreenFile: {
    name: string;
    time: string;
    size: number;
  };
  ScreenResult: {
    name: string;
    time: string;
    width?: number;
    height?: number;
  };
  SetItem: {
    package: string;
    source: string;
    ref: string;
    version?: string;
    sha256?: string;
    file?: string;
  };
  Settings: {
    rules: string[] | null;
    rules_at?: string;
    zone?: string;
    paused_until?: string;
    open_until?: string;
    attended?: boolean;
  };
  SitePause: {
    since: string;
    until?: string;
  };
  Source: {
    input: string;
    repo: string;
    ref?: string;
    sha: string;
  };
  Status: {
    looked: string;
    parts: Schemas["StatusPart"][] | null;
  };
  StatusPart: {
    name: string;
    state: string;
    text: string;
  };
  TestResult: {
    mesa?: Schemas["MesaResult"];
    name: string;
    passed: boolean;
    exit_code: number;
    seconds: number;
    timed_out?: boolean;
    skipped?: boolean;
    tail?: string;
    files?: string[];
    error?: string;
    bench?: Schemas["BenchUpload"];
    boot?: string;
  };
  TestSpec: {
    name: string;
    builtin?: string;
    script?: string;
    timeout_sec?: number;
    require_watchdog?: boolean;
    gui?: boolean;
    skip_on_screen?: boolean;
    identity?: Schemas["IdentityCheck"];
    payload?: Schemas["PayloadFile"][];
    bench?: Schemas["BenchRun"];
  };
  VerdictRequest: {
    state: string;
    note: string;
    confirm?: boolean;
  };
  WebCut: {
    id: number;
    account: number;
    at: string;
    erase: boolean;
  };
  WebCuts: {
    cuts: Schemas["WebCut"][] | null;
  };
  WebSessionEnded: {
    session: string;
  };
  WebSignIn: {
    account: number;
    handle: string;
  };
  WebSignedIn: {
    account: number;
    handle: string;
    cuts: Schemas["WebCut"][] | null;
  };
  WhyBody: {
    why?: string;
    confirm?: boolean;
  };
  WindowChange: {
    add?: string;
    remove?: string;
    rules?: string[];
    replace_always?: boolean;
    replace?: boolean;
    resume?: boolean;
  };
  WindowWanted: {
    rules: string[] | null;
    at: string;
  };
};

// Every route of labd the web calls, as labd registers it: its path's
// parameters, its query, the body it reads and what it answers.
export type Routes = {
  /** Release one's Lease. With force a Maintainer ends another person's, saying why. */
  "DELETE /api/devices/{name}/lease": {
    params: {
      name: string;
    };
    query: {
      holder?: string;
      force?: string;
      why?: string;
    };
    body: undefined;
    answer: string;
  };
  /** Acknowledge a cut once it is applied: it leaves the list. A cut acknowledged before is no error. */
  "DELETE /api/web/cuts/{id}": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: string;
  };
  /** The latest builds. */
  "GET /api/builds": {
    params: Record<string, never>;
    query: {
      limit?: string;
    };
    body: undefined;
    answer: Schemas["Build"][];
  };
  /** One build. */
  "GET /api/builds/{id}": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["Build"];
  };
  /** One of the files a build made. */
  "GET /api/builds/{id}/files/{name}": {
    params: {
      id: string;
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Uint8Array;
  };
  /** A build's log: all of it, or with offset what it holds from that byte on, with where it now ends (X-Log-Offset) and the build's state (X-Build-State). With wait, in seconds, an answer with nothing new is held until there is more or the build ends. */
  "GET /api/builds/{id}/log": {
    params: {
      id: string;
    };
    query: {
      offset?: string;
      wait?: string;
    };
    body: undefined;
    answer: string;
  };
  /** The Macs the viewer sees. */
  "GET /api/devices": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["DeviceView"][];
  };
  /** One Mac, with its kernel events of the last 24 hours. */
  "GET /api/devices/{name}": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["DeviceWithEvents"];
  };
  /** The Mac's Audit log, for Maintainers and the Mac's Volunteer. */
  "GET /api/devices/{name}/audit": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["AuditEntry"][];
  };
  /** The Mac's Exec record as far as the viewer may read it, the latest first. */
  "GET /api/devices/{name}/execs": {
    params: {
      name: string;
    };
    query: {
      limit?: string;
    };
    body: undefined;
    answer: Schemas["ExecEvent"][];
  };
  /** The Mac's Lease record, the latest first. */
  "GET /api/devices/{name}/leases": {
    params: {
      name: string;
    };
    query: {
      limit?: string;
    };
    body: undefined;
    answer: Schemas["LeaseEvent"][];
  };
  /** The Mac's journal or kernel log, read from the Mac now. */
  "GET /api/devices/{name}/logs": {
    params: {
      name: string;
    };
    query: {
      source?: string;
      lines?: string;
      unit?: string;
    };
    body: undefined;
    answer: string;
  };
  /** The Mac's macOS side. */
  "GET /api/devices/{name}/macos": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["MacOSSide"];
  };
  /** The Mac's macOS run, the one that waits or the last; a Mac that had none is not found. */
  "GET /api/devices/{name}/macos-runs": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["MacOSRun"];
  };
  /** The Mac's kept screens, the latest first. */
  "GET /api/devices/{name}/screens": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["ScreenFile"][];
  };
  /** One kept screen; latest is the newest, whose name is in X-Screen-Name. */
  "GET /api/devices/{name}/screens/{file}": {
    params: {
      name: string;
      file: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Uint8Array;
  };
  /** The Releases, each with its verdict. */
  "GET /api/installed": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["Release"][];
  };
  /** The latest jobs the viewer sees, of one Mac or of all. */
  "GET /api/jobs": {
    params: Record<string, never>;
    query: {
      device?: string;
      limit?: string;
    };
    body: undefined;
    answer: Schemas["Job"][];
  };
  /** One job. */
  "GET /api/jobs/{id}": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["Job"];
  };
  /** One of a job's files. */
  "GET /api/jobs/{id}/files/{name...}": {
    params: {
      id: string;
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Uint8Array;
  };
  /** Macs by Chip: every Mac, or with show=leased those the viewer leases, as the Macs page groups them, and the Macs waiting for a person. */
  "GET /api/macs": {
    params: Record<string, never>;
    query: {
      show?: string;
    };
    body: undefined;
    answer: Schemas["MacsShown"];
  };
  /** My Macs: a card for each Mac the viewer lends, as its Volunteer sees it, its macOS side and the wait of its macOS run among it, and the Macs that left. */
  "GET /api/my-macs": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["MyMacs"];
  };
  /** People: the requests waiting, everyone the lab knows with their kind, and the record of who did what. */
  "GET /api/people": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["PeopleShown"];
  };
  /** A person's row opened: what the lab keeps of them, and the sentence of each action that asks twice, empty where the viewer may not use it. */
  "GET /api/people/{id}": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["PersonOpened"];
  };
  /** Every report, Hidden ones too, newest first, with how each arrived: a Maintainer's list. */
  "GET /api/reports": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["ReportListed"][];
  };
  /** One report as its page has it. A Hidden report is a Maintainer's alone: to anyone else it is not found, as a report the lab never had. */
  "GET /api/reports/{id}": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["ReportShown"];
  };
  /** The package sets. */
  "GET /api/sets": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["PackageSet"][];
  };
  /** One package set. */
  "GET /api/sets/{name}": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["PackageSet"];
  };
  /** A lab sign-in that waits for its approval: which Mac, which account ran it, and whether it replaces the Mac's handle. Only the person whose Lab token ran it reads it, under the handle they have now; anyone else is refused (403). */
  "GET /api/sign-in/mac/{id}": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["PendingLabSignIn"];
  };
  /** The lab's parts as labd last saw them, and when it looked: empty until it has looked once. */
  "GET /api/status": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["Status"];
  };
  /** The live stream of what changes on the Macs, jobs and builds the viewer sees. The web relays it at /live. */
  "GET /api/stream": {
    params: Record<string, never>;
    query: {
      device?: string;
    };
    body: undefined;
    answer: never;
  };
  /** The Aurora feature-support table per chip generation, from Verified runs. */
  "GET /api/v1/aurora.json": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["AuroraExport"];
  };
  /** The compatibility matrix, with each cell's agreement per machine, grouped by build, Release or model. */
  "GET /api/v1/matrix.json": {
    params: Record<string, never>;
    query: {
      group?: string;
      build?: string;
      set?: string;
      release?: string;
      kernel?: string;
      stack?: string;
      model?: string;
      gen?: string;
      chip?: string;
      soc?: string;
      runs?: string;
      tool?: string;
      from?: string;
      to?: string;
      confirmed?: string;
      layer?: string;
      state?: string;
    };
    body: undefined;
    answer: Schemas["MatrixExport"];
  };
  /** Omarchy against macOS on the same Macs, per Configuration, for one Benchmark set and Release. */
  "GET /api/v1/performance.json": {
    params: Record<string, never>;
    query: {
      set?: string;
      release?: string;
      volunteers?: string;
    };
    body: undefined;
    answer: Schemas["PerfExport"];
  };
  /** Every Published report exactly as uploaded, with its link and upload time. */
  "GET /api/v1/reports.json": {
    params: Record<string, never>;
    query: {
      build?: string;
      set?: string;
      release?: string;
      kernel?: string;
      stack?: string;
      model?: string;
      gen?: string;
      chip?: string;
      soc?: string;
      runs?: string;
      tool?: string;
      from?: string;
      to?: string;
      confirmed?: string;
    };
    body: undefined;
    answer: Schemas["ReportsExport"];
  };
  /** The cuts not acknowledged yet, the oldest first: for each, delete the account's sessions begun before at, and with erase (a forgetting) the account itself if it was made before at. Asked when the web starts and twice a minute. */
  "GET /api/web/cuts": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["WebCuts"];
  };
  /** Change what the lab keeps of a Mac, its Mac handle among it. */
  "PATCH /api/devices/{name}": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["DevicePatch"];
    answer: Schemas["DeviceView"];
  };
  /** Cancel a build. */
  "POST /api/builds/{id}/cancel": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: string;
  };
  /** Say the hands-on part of a Compare is done. */
  "POST /api/compares/{id}/done": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["CompareHandsDone"];
  };
  /** Publish a Compare. */
  "POST /api/compares/{id}/publish": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["Job"];
  };
  /** Mark a Volunteer's Mac Counted, or take the mark away. */
  "POST /api/devices/{name}/counted": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["CountedRequest"];
    answer: Schemas["DeviceView"];
  };
  /** End the Mac's enrollment. */
  "POST /api/devices/{name}/end-enrollment": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: string;
  };
  /** Take a Lease on the Mac, or renew one's own. */
  "POST /api/devices/{name}/lease": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["LeaseRequest"];
    answer: Schemas["Lease"];
  };
  /** Say one is at the Mac for its macOS run: a Maintainer, the Mac's Volunteer, or an M team member at a Lab-owned Mac. */
  "POST /api/devices/{name}/macos/at-mac": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["MacOSRun"];
  };
  /** Hard reset the Mac. */
  "POST /api/devices/{name}/reset": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: string;
  };
  /** Capture the Mac's screen now. */
  "POST /api/devices/{name}/screenshot": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["ScreenResult"];
  };
  /** Change the weekly schedule of a Volunteer Mac's Availability window. */
  "POST /api/devices/{name}/window": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["WindowChange"];
    answer: Schemas["WindowWanted"] | null;
  };
  /** Promote a Mac from a Release's Installed run that passed on it. Without confirm nothing changes and the answer is the sentence to confirm; with it, what was promoted. */
  "POST /api/installed/{release}/promote": {
    params: {
      release: string;
    };
    query: Record<string, never>;
    body: Schemas["PromoteReq"];
    answer: Schemas["PromotionAsked"] | Schemas["PromotionDone"];
  };
  /** Give a Release its verdict, change it or revoke it. */
  "POST /api/installed/{release}/verdict": {
    params: {
      release: string;
    };
    query: Record<string, never>;
    body: Schemas["VerdictRequest"];
    answer: Schemas["ReleaseAnswer"];
  };
  /** Queue a job. */
  "POST /api/jobs": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["JobSpec"];
    answer: Schemas["Job"];
  };
  /** Cancel a job. */
  "POST /api/jobs/{id}/cancel": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: string;
  };
  /** Publish a job's report. */
  "POST /api/jobs/{id}/publish": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["PublishedReport"];
  };
  /** Queue a job again. */
  "POST /api/jobs/{id}/retry": {
    params: {
      id: string;
    };
    query: {
      holder?: string;
    };
    body: undefined;
    answer: Schemas["Job"];
  };
  /** One's own Mac leaves the lab. It asks twice. */
  "POST /api/my-macs/{name}/leave": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Limit one's own Mac to Qualification. It asks twice. */
  "POST /api/my-macs/{name}/limit": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Set up macOS on one's own Mac: the macOS runner's one-time line, shown once. */
  "POST /api/my-macs/{name}/macos": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["MacOSLine"];
  };
  /** Pause one's own Mac, until Resume or until a time. It asks twice. */
  "POST /api/my-macs/{name}/pause": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["PauseBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** End the Limit taken on the site. */
  "POST /api/my-macs/{name}/remove-limit": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["FormDone"];
  };
  /** Delete for good a report the lab published from one's own Mac in its current enrollment. It asks twice. */
  "POST /api/my-macs/{name}/reports/{id}/delete": {
    params: {
      name: string;
      id: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** End the Pause taken on the site. */
  "POST /api/my-macs/{name}/resume": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["FormDone"];
  };
  /** Set one's own Mac's weekly Availability window: always, closed, or custom days and hours. */
  "POST /api/my-macs/{name}/window": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["AvailabilityBody"];
    answer: Schemas["FormDone"];
  };
  /** Mark a GitHub handle as M team, or give it an Invite. */
  "POST /api/people/mark": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["MarkBody"];
    answer: Schemas["FormDone"];
  };
  /** End all access of a person: their browsers and Lab tokens. Only an Admin ends a Maintainer's. It asks twice. */
  "POST /api/people/{account}/end-all-access": {
    params: {
      account: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Revoke a person's Lab token. It asks twice. */
  "POST /api/people/{account}/tokens/{token}/revoke": {
    params: {
      account: string;
      token: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Block a person, with a reason. Only an Admin blocks a Maintainer; nobody blocks an Admin or themselves. It asks twice. */
  "POST /api/people/{id}/block": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: Schemas["ReasonBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Raise a person's cap, in Macs. */
  "POST /api/people/{id}/cap": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: Schemas["CapBody"];
    answer: Schemas["FormDone"];
  };
  /** End the enrollment of a Mac the person lends. It asks twice. */
  "POST /api/people/{id}/enrollments/{mac}/end": {
    params: {
      id: string;
      mac: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Forget a person. Only an Admin forgets a Maintainer. It asks twice. */
  "POST /api/people/{id}/forget": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** End the Lease the person holds on the Mac, saying why if one wishes. It asks twice. */
  "POST /api/people/{id}/leases/{mac}/end": {
    params: {
      id: string;
      mac: string;
    };
    query: Record<string, never>;
    body: Schemas["WhyBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Mark a person as M team. */
  "POST /api/people/{id}/m-team": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["FormDone"];
  };
  /** Remove a person from the M team, ending their Leases. It asks twice. */
  "POST /api/people/{id}/m-team/remove": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Sign a Mac signed in as the person out. It asks twice. */
  "POST /api/people/{id}/macs/{signin}/sign-out": {
    params: {
      id: string;
      signin: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Make a person a Maintainer: an Admin's to do. */
  "POST /api/people/{id}/maintainer": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["FormDone"];
  };
  /** Remove a Maintainer, who stays on the M team: an Admin's to do. It asks twice. */
  "POST /api/people/{id}/maintainer/remove": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Approve a person's request to lend. */
  "POST /api/people/{id}/request/approve": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["FormDone"];
  };
  /** Decline a person's request to lend, with a reason they are shown. */
  "POST /api/people/{id}/request/decline": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: Schemas["ReasonBody"];
    answer: Schemas["FormDone"];
  };
  /** Unblock a person. */
  "POST /api/people/{id}/unblock": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["FormDone"];
  };
  /** Delete a report and its evidence for good. It asks twice. */
  "POST /api/reports/{id}/delete": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Hide a report from every public page and export. */
  "POST /api/reports/{id}/hide": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["FormDone"];
  };
  /** Show a Hidden report again. */
  "POST /api/reports/{id}/show": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["FormDone"];
  };
  /** Approve a lab sign-in, once, as the person whose Lab token ran it: the Mac signs the lab's challenge and is signed in as them. A sign-in refused on the way is answered with why: 409 for the Mac's or the sign-in's own refusal, 503 for a Mac labd did not reach, and a Web pass's refusal, with its header, for the person Blocked or the session cut meanwhile. The waiting lab sign-in hears the same, and the address is stale after either. */
  "POST /api/sign-in/mac/{id}/approve": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["MacSignIn"];
  };
  /** Tell labd that a person ended one of their sessions, before it is deleted: a Web pass that names it is refused from then on, and its streams end. The end is kept once the writes under the session let in before are done; when one is still under way after five seconds the answer is 503, the session refused meanwhile and kept as ended once that write is done. */
  "POST /api/web/sessions/ended": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["WebSessionEnded"];
    answer: string;
  };
  /** Tell labd who signed in, before the session is made: labd makes the person or updates their handle and when they were last seen. A Blocked account is refused with the Blocked sentence (403). The answer carries the person's cuts not acknowledged yet, which are applied before the session is made. */
  "POST /api/web/sign-in": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["WebSignIn"];
    answer: Schemas["WebSignedIn"];
  };
};

export type Route = keyof Routes;

// How each route is called: the credential it takes, how its answer is read,
// whether the read relay passes it on for a browser, and the headers of its
// answer that say more.
export const routes: {
  readonly [R in Route]: {
    readonly credential: "none" | "Lab token" | "Web pass" | "either" | "the web's own pass";
    readonly media: "json" | "text" | "bytes" | "stream";
    readonly relay: boolean;
    readonly tells: readonly string[];
  };
} = {
  "DELETE /api/devices/{name}/lease": { credential: "either", media: "text", relay: false, tells: [] },
  "DELETE /api/web/cuts/{id}": { credential: "the web's own pass", media: "text", relay: false, tells: [] },
  "GET /api/builds": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/builds/{id}": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/builds/{id}/files/{name}": { credential: "either", media: "bytes", relay: true, tells: [] },
  "GET /api/builds/{id}/log": { credential: "either", media: "text", relay: true, tells: ["X-Log-Offset", "X-Build-State"] },
  "GET /api/devices": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/devices/{name}": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/devices/{name}/audit": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/devices/{name}/execs": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/devices/{name}/leases": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/devices/{name}/logs": { credential: "either", media: "text", relay: true, tells: [] },
  "GET /api/devices/{name}/macos": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/devices/{name}/macos-runs": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/devices/{name}/screens": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/devices/{name}/screens/{file}": { credential: "either", media: "bytes", relay: true, tells: ["X-Screen-Name"] },
  "GET /api/installed": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/jobs": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/jobs/{id}": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/jobs/{id}/files/{name...}": { credential: "either", media: "bytes", relay: true, tells: [] },
  "GET /api/macs": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/my-macs": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/people": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/people/{id}": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/reports": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/reports/{id}": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/sets": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/sets/{name}": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/sign-in/mac/{id}": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/status": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/stream": { credential: "either", media: "stream", relay: false, tells: [] },
  "GET /api/v1/aurora.json": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/v1/matrix.json": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/v1/performance.json": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/v1/reports.json": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/web/cuts": { credential: "the web's own pass", media: "json", relay: false, tells: [] },
  "PATCH /api/devices/{name}": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/builds/{id}/cancel": { credential: "either", media: "text", relay: false, tells: [] },
  "POST /api/compares/{id}/done": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/compares/{id}/publish": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/devices/{name}/counted": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/devices/{name}/end-enrollment": { credential: "either", media: "text", relay: false, tells: [] },
  "POST /api/devices/{name}/lease": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/devices/{name}/macos/at-mac": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/devices/{name}/reset": { credential: "either", media: "text", relay: false, tells: [] },
  "POST /api/devices/{name}/screenshot": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/devices/{name}/window": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/installed/{release}/promote": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/installed/{release}/verdict": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/jobs": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/jobs/{id}/cancel": { credential: "either", media: "text", relay: false, tells: [] },
  "POST /api/jobs/{id}/publish": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/jobs/{id}/retry": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/my-macs/{name}/leave": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/my-macs/{name}/limit": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/my-macs/{name}/macos": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/my-macs/{name}/pause": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/my-macs/{name}/remove-limit": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/my-macs/{name}/reports/{id}/delete": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/my-macs/{name}/resume": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/my-macs/{name}/window": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/mark": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{account}/end-all-access": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{account}/tokens/{token}/revoke": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/block": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/cap": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/enrollments/{mac}/end": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/forget": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/leases/{mac}/end": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/m-team": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/m-team/remove": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/macs/{signin}/sign-out": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/maintainer": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/maintainer/remove": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/request/approve": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/request/decline": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/people/{id}/unblock": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/reports/{id}/delete": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/reports/{id}/hide": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/reports/{id}/show": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/sign-in/mac/{id}/approve": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/web/sessions/ended": { credential: "the web's own pass", media: "text", relay: false, tells: [] },
  "POST /api/web/sign-in": { credential: "the web's own pass", media: "json", relay: false, tells: [] },
};
