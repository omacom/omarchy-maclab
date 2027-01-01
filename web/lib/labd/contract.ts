// Written by scripts/contract.mjs from api/openapi.yaml: never by hand. After
// a change to labd's contract, run `pnpm --filter web contract`.

// The contract this was written from: any change to it, a word included,
// asks for this file to be written again.
export const contractSHA256 = "1c48edf53664cf2339901e30114d78f44eb9a43b9b5effa81afb19ec143dae4e";

// The shapes of labd's answers and of what it reads, by the names of its Go types.
export type Schemas = {
  AcceptTermsBody: {
    accept_terms: string;
  };
  AgentOutcome: {
    to: string;
    to_sha256: string;
    lab_release?: string;
    outcome: string;
    at: string;
    why?: string;
  };
  ArrivedView: {
    Job: string;
    JobHref: string;
    Asked: string;
    Mac: string;
    Queued: string;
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
  AuroraChipView: {
    Key: string;
    Name: string;
    Line: string;
    Rows: Schemas["AuroraRowView"][] | null;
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
  AuroraPage: {
    Empty: boolean;
    Chips: Schemas["AuroraChipView"][] | null;
    Untested: string;
    Package: string;
    SourceURL: string;
    SourceTitle: string;
    Note: string;
    Version: number;
  };
  AuroraRowView: {
    Chip: string;
    Feature: string;
    State: string;
    FeatureHref: string;
    FeatureName: string;
    Layer: string;
    Title: string;
    Badge: Schemas["BadgeView"];
    Tested: boolean;
    Machines: string;
    Aurora: Schemas["ExpectedView"];
    Asahi: Schemas["ExpectedView"];
    Runs: Schemas["RunLinksView"];
    Versions: string;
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
  BadgeView: {
    State: string;
    Label: string;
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
  BoardFile: {
    Board: string;
    SoC: string;
    Model: string;
    GPU: string;
    Display: string;
    WiFi: string;
    Sleep: string;
    DisplayEndpoint?: string;
    KnownGaps?: Schemas["BoardGap"][];
  };
  BoardGap: {
    Area: string;
    Detail: string;
    Source?: string;
  };
  BootData: {
    Mac: string;
    Kernel: string;
    SHA: string;
    Source: string;
    Cmdline: string;
    Scripts: string;
    Timeout: string;
    Tests: string[] | null;
    ScriptsGUI: boolean;
    Flash: string;
    Maintainer: boolean;
    Admin: boolean;
    MaySource: boolean;
    MayCrash: boolean;
    Macs: Schemas["BootMac"][] | null;
    NotOffered: string;
    Unchosen: boolean;
    GuideMac: string;
    Offered: Schemas["BootTest"][] | null;
    BuildsClosed: string;
    CrashSentence: string;
  };
  BootLatency: {
    from: string;
    to: string;
    macs: Schemas["MacBoots"][] | null;
  };
  BootMac: {
    Name: string;
    About: string;
    Chip: string;
    Chosen: boolean;
  };
  BootSample: {
    time: string;
    seconds: number;
    job: string;
  };
  BootTest: {
    Name: string;
    About: string;
    Checked: boolean;
    GUI: boolean;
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
  BuildRow: {
    BuildID: string;
    Set: string;
    SetSource: string;
    Label: string;
    Words: string;
    Href: string;
    Runtime: string;
    Built: string;
    Kernel: string;
    Boot: string;
    SetHref: string;
    Latest: string;
    Runs: number;
    Verified: number;
    Models: string;
    Tools: string;
  };
  BuildView: {
    Label: string;
    Words: string;
    Href: string;
    MatchedSet: string;
    SetHref: string;
    SetPage: string;
    Runtime: string;
    Release: string;
    Extras: string[] | null;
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
  CandidatePage: {
    Name: string;
    Runs: string;
    VerifiedRuns: string;
    Verdict: string;
    Words: string;
    Lab: string;
    Failures: Schemas["FindingView"][] | null;
    Partials: Schemas["FindingView"][] | null;
    Tested: boolean;
    Matrix: Schemas["MatrixView"];
    Legend: Schemas["LegendView"];
    Reports: Schemas["RunView"][] | null;
    Matched: Schemas["RunView"][] | null;
  };
  CandidateRow: {
    Name: string;
    Href: string;
    Verdict: string;
    Words: string;
    Lab: string;
    Latest: string;
    Runs: number;
    Verified: number;
    Models: string;
  };
  CandidatesPage: {
    Sets: Schemas["CandidateRow"][] | null;
    Builds: Schemas["BuildRow"][] | null;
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
  CatalogueGapRow: {
    Feature: string;
    Href: string;
    Name: string;
    Layer: string;
    Chips: string;
    Issue: Schemas["IssueView"] | null;
  };
  CatalogueGapsView: {
    Issues: boolean;
    Gaps: Schemas["CatalogueGapRow"][] | null;
  };
  CellView: {
    Class: string;
    Title: string;
    Feature: string;
    State: string;
    Verified: string;
    Kernels: string;
    TestedAt: string;
    Link: string;
    Glyph: string;
    Tip: Schemas["TipView"];
  };
  ChangedTerms: {
    date: string;
    sha256: string;
  };
  ChannelKernel: {
    Channel: string;
    Version: string;
    Kernel: string;
    SHA256: string;
    Checked: string;
    Aura?: string;
    UBoot?: string;
    BootPackage?: string;
    BootSHA256?: string;
    PolicyPackage?: string;
    PolicySHA256?: string;
    Defaults?: Schemas["InstallDefaults"];
    StartupRules: boolean;
    Stale: boolean;
    Trees: Schemas["BoardFile"][] | null;
  };
  ChipExpected: {
    Key: string;
    Name: string;
    Expected: Schemas["ExpectedView"][] | null;
  };
  ChipView: {
    Key: string;
    Words: string;
    Href: string;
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
  ComparePackage: {
    Name: string;
    Version: string;
    SHA256: string;
  };
  ComparePage: {
    Mac: string;
    C: Schemas["CompareView"] | null;
  };
  CompareRequest: {
    mac: string;
    before: string;
    after: string;
    macos?: boolean;
    force_macos?: boolean;
    tier?: string;
    hands?: boolean;
    bench?: string;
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
  CompareRowView: {
    Name: string;
    Unit: string;
    A: string;
    B: string;
    Delta: string;
    Verdict: string;
    Class: string;
    Tolerance: string;
    Note: string;
    MacOS: string;
    MacOSDelta: string;
    MacOSVerdict: string;
    MacOSClass: string;
    MacOSNote: string;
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
  CompareSideView: {
    Side: string;
    Set: string;
    Boot: string;
    Kernel: string;
    BootIn: string;
    GPUFirmware: string;
    SIO: string;
    Thunderbolt: string;
    FailedUnits: string;
    OMT: string;
    Error: string;
    Journal: string;
    Packages: Schemas["ComparePackage"][] | null;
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
  CompareView: {
    ID: string;
    Before: string;
    After: string;
    Tier: string;
    Bench: string;
    Sides: Schemas["CompareSideView"][] | null;
    Rows: Schemas["CompareRowView"][] | null;
    MacOS: boolean;
    Checks: Schemas["CompareCheck"][] | null;
    Regressed: number;
    Fixed: number;
    Published: string;
    Hands: string;
    CanPublish: boolean;
    Waiting: boolean;
  };
  ComparesPage: {
    Compares: Schemas["ComparesRow"][] | null;
  };
  ComparesRow: {
    ID: string;
    Mac: string;
    Before: string;
    After: string;
    Tier: string;
    MacOS: boolean;
    Hands: boolean;
    State: string;
    StateClass: string;
    Verdicts: string;
    Published: string;
    Href: string;
    When: string;
  };
  ConfigDifference: {
    Option: string;
    Asahi: string;
    Kernel: string;
  };
  Configuration: {
    board?: string;
    cpu?: number;
    gpu?: number;
  };
  ConfigurationView: {
    N: number;
    Label: string;
  };
  ConfirmBody: {
    confirm?: boolean;
  };
  CountedRequest: {
    counted: boolean | null;
  };
  Counts: {
    Pass: number;
    Fail: number;
    Gap: number;
    Skip: number;
  };
  DataPage: {
    LicenseURL: string;
    Schema: number;
    UploadsPerHour: number;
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
  EnrollmentAsked: {
    confirm: string;
    device_id: string;
  };
  EnrollmentBody: {
    device_id?: string;
    confirm?: boolean;
  };
  EveryReport: {
    Count: string;
    Rows: Schemas["MaintainerRow"][] | null;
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
  ExpectedView: {
    Class: string;
    Words: string;
  };
  Facts: {
    memory_kib?: number;
    hostname: string;
    machine: string;
    dt_model: string;
    compatible?: string[];
    bootloader: string;
    initramfs: string;
    touch_id_online?: boolean;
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
  FeatureBuild: {
    Board: string;
    Stack: string;
    BuildID: string;
    Version: string;
    Build: string;
    Cell: Schemas["CellView"];
    Words: string;
    Day: string;
    Href: string;
  };
  FeatureHead: {
    ID: string;
    Name: string;
    Layer: string;
    LayerWords: string;
    Href: string;
  };
  FeatureLayer: {
    Layer: string;
    Title: string;
    Features: Schemas["FeatureRow"][] | null;
  };
  FeaturePage: {
    ID: string;
    Name: string;
    Layer: string;
    LayerWords: string;
    BuildsOn: string;
    BuildsOnHref: string;
    Note: string;
    Bar: Schemas["FilterBarView"];
    Any: boolean;
    Results: Schemas["FeatureSummary"][] | null;
    Legend: Schemas["LegendView"];
    Checks: string[] | null;
    Chips: Schemas["ChipExpected"][] | null;
    PerBoard: string;
  };
  FeatureResult: {
    Board: string;
    BuildID: string;
    Class: string;
    Href: string;
    Details: string;
    Glyph: string;
    Tip: Schemas["TipView"];
  };
  FeatureRow: {
    ID: string;
    Name: string;
    Href: string;
    Checks: string;
    Results: Schemas["FeatureResult"][] | null;
  };
  FeatureSummary: {
    Board: string;
    Stack: string;
    StackWords: string;
    Name: string;
    Href: string;
    HistoryID: string;
    Cell: Schemas["CellView"];
    Words: string;
    Day: string;
    DayHref: string;
    DayTitle: string;
    Builds: Schemas["FeatureBuild"][] | null;
  };
  FeaturesPage: {
    Version: number;
    Bar: Schemas["FilterBarView"];
    NoneMatches: boolean;
    Layers: Schemas["FeatureLayer"][] | null;
    Legend: Schemas["LegendView"];
  };
  Field: {
    Name: string;
    Value: string;
  };
  FilterBarView: {
    Action: string;
    Hidden: Schemas["Field"][] | null;
    Selects: Schemas["SelectView"][] | null;
    Dates: Schemas["Field"][] | null;
    HasCheck: boolean;
    Confirmed: boolean;
    Count: number;
    CountWords: string;
    Verb: string;
    Chips: Schemas["ChipView"][] | null;
    Clear: string;
    Exports: Schemas["LinkView"][] | null;
    NoneMatches: boolean;
  };
  FindingView: {
    State: string;
    Badge: Schemas["BadgeView"];
    Model: string;
    Label: string;
    FeatureHref: string;
    FeatureName: string;
    Summary: string;
  };
  FirstBaseline: {
    job?: string;
    outcome?: string;
  };
  FleetBootBody: {
    target: string;
    ticket: string;
  };
  FleetInterval: {
    start: string;
    end: string;
    state: string;
  };
  FleetTimeline: {
    from: string;
    to: string;
    macs: Schemas["MacIntervals"][] | null;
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
  GapRow: {
    Outcome: string;
    Feature: string;
    FeatureHref: string;
    FeatureName: string;
    Chip: string;
    SoC: string;
    Models: string;
    Runs: Schemas["RunLinksView"];
    Issue: Schemas["IssueView"] | null;
  };
  GapsPage: {
    Issues: boolean;
    Regressions: Schemas["RegressionRow"][] | null;
    Reported: Schemas["ReportedGroup"][] | null;
    Unclaimed: Schemas["UnclaimedRow"][] | null;
    Missing: Schemas["CatalogueGapsView"];
    Unverified: Schemas["CatalogueGapsView"];
  };
  GateExclusion: {
    by: string;
    reason: string;
    time: string;
  };
  GlobeBody: {
    device_id: string;
    city: string;
    avatar: boolean;
  };
  GlobeJob: {
    id: string;
    phase: string;
    at_ms: number;
    outcome?: string;
  };
  GlobePerson: {
    key: string;
    handle: string;
    city: string;
    avatar_id?: number;
  };
  GlobePlace: {
    macos_seen_ms?: number;
    switching?: string;
    restart?: Schemas["FleetBootBody"];
    restart_failed?: boolean;
    activity?: Schemas["GlobeJob"][];
    passed_tests?: number;
    host_key?: string;
    borrower_key?: string;
    joined_ms?: number;
    history?: Schemas["GlobeSpan"][];
    leases?: Schemas["GlobeSpan"][];
    online: boolean;
    memory_kib?: number;
    expires_ms?: number;
    extended?: boolean;
    city: string;
    host?: string;
    basis?: string;
    borrower?: string;
    avatar_id?: number;
    handle_key?: string;
    handle_avatar_id?: number;
    edit_id?: string;
    other_host?: boolean;
  };
  GlobeProfile: {
    city: string;
    avatar: boolean;
  };
  GlobeSpan: {
    borrower_key?: string;
    start_ms: number;
    end_ms: number;
    state: string;
    borrower?: string;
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
  HomePage: {
    MovedHere: boolean;
    OldSite: string;
    InstallURL: string;
    Empty: boolean;
    Matrix: Schemas["MatrixView"];
    Legend: Schemas["LegendView"];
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
  InstallDefaults: {
    Installer: string;
    Image: string;
    CatalogSHA256: string;
    DeepSleep: {
      [member: string]: Schemas["SleepDefault"];
    } | null;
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
  InventoryEntry: {
    Compatible: string;
    Nodes: string;
    Outcome: string;
    OutcomeWords: string;
    Feature: string;
    Layer: string;
  };
  InventoryView: {
    HasNodes: boolean;
    Nodes: number;
    Bound: number;
    None: number;
    Containers: number;
    Disabled: number;
    Unclaimed: number;
    Unknown: Schemas["InventoryEntry"][] | null;
    Known: Schemas["InventoryEntry"][] | null;
    Config: Schemas["KernelConfigView"] | null;
  };
  IssueView: {
    Repo: string;
    URL: string;
    Title: string;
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
  JobActs: {
    done?: boolean;
    publish_compare?: string;
    publish?: boolean;
    cancel: boolean;
    retry: boolean;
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
  JobShown: {
    start: number;
    job: Schemas["WebJob"];
    acts: Schemas["JobActs"];
    next: number;
    more: boolean;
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
  KernelConfigView: {
    Options: string;
    Reference: string;
    Listed: string;
    Differences: Schemas["ConfigDifference"][] | null;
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
  LegendView: {
    States: Schemas["Swatch"][] | null;
    Works: string;
    Agreement: number;
  };
  LendApproveBody: {
    code: string;
    name?: string;
    accept_terms: string;
    replace_signin?: string;
    replace_account_id?: number;
    replace_signed_at?: number;
  };
  LendAskFirst: {
    request: Schemas["LendNeedsRequest"];
  };
  LendAsked: {
    when: string;
    model: string;
    reason: string;
  };
  LendCode: {
    code: string;
    model_id: string;
    model_name: string;
    name: string;
    replacing_handle: string;
    replacing_account_id: number;
    replacing_signed_at: number;
  };
  LendCodeBody: {
    code: string;
  };
  LendConfirmDone: {
    done: string;
    my_macs: boolean;
  };
  LendConfirmOpened: {
    terms: Schemas["TermsShown"];
    handle: string;
    address: string;
    preview: boolean;
  };
  LendModel: {
    id: string;
    name: string;
    portable: boolean;
  };
  LendNeedsRequest: {
    model_id: string;
    model_name: string;
    waiting: Schemas["LendAsked"] | null;
    declined: Schemas["LendAsked"] | null;
  };
  LendPage: {
    terms: Schemas["TermsShown"];
    address: string;
    install_url: string;
    signed_in: boolean;
    leave: boolean;
    waiting: Schemas["LendAsked"] | null;
    declined: Schemas["LendAsked"] | null;
    models: Schemas["LendModel"][] | null;
    model: string;
    lends: number;
    cap: number;
    at_cap: boolean;
  };
  LendRequestBody: {
    model: string;
    note?: string;
    contact?: string;
  };
  LendToConfirm: {
    lend: Schemas["LendCode"];
  };
  LentEnrollment: {
    name: string;
    device_id: string;
  };
  LineupBoardView: {
    Board: string;
    Name: string;
    Href: string;
    Runs: string;
    Last: string;
    Tested: boolean;
    Verified: number;
  };
  LineupRowView: {
    Name: string;
    Chip: string;
    ChipName: string;
    Boards: string;
    BoardNames: string;
    Tested: boolean;
    Statuses: Schemas["LineupStatusView"][] | null;
    Testing: Schemas["LineupBoardView"][] | null;
  };
  LineupStatusView: {
    Area: string;
    State: string;
    Source: string;
    Title: string;
    Badge: Schemas["BadgeView"];
    Unconfirmed: boolean;
    Note: string;
    Boards: Schemas["LineupTested"][] | null;
  };
  LineupTested: {
    Board: string;
    Name: string;
    State: string;
    Title: string;
    Badge: Schemas["BadgeView"];
    Unconfirmed: boolean;
  };
  LinkView: {
    Name: string;
    Href: string;
  };
  ListedJob: {
    what: string;
    kind: string;
    device: string;
    id: string;
    state: string;
    outcome?: string;
    created: string;
    maintainer?: string;
  };
  LiveData: {
    API: string;
    CSRF: string;
    Until?: string;
    ViewOnly: boolean;
    NotNow: string;
    Screen: string;
    ScreenAt: string;
    Logs: string;
    Events: Schemas["RecordShownLine"][] | null;
    Reset: Schemas["LiveReset"] | null;
  };
  LiveFence: {
    Holder: string;
    Until: string;
    CanLease: boolean;
    Why: string;
  };
  LiveReset: {
    Why: string;
    Sentence: string;
  };
  MacActsShown: {
    run?: string;
    boot?: string;
    compare?: string;
    performance?: string;
    reset?: string;
    prove?: string;
    handle?: string;
    end_lease?: string;
  };
  MacBoots: {
    name: string;
    samples: Schemas["BootSample"][] | null;
  };
  MacCard: {
    globe?: Schemas["GlobeBody"];
    done_compare: string;
    hands_job?: string;
    state_class: string;
    kernel: string;
    job: string;
    since: string;
    device_id: string;
    name: string;
    configuration: string;
    chip: string;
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
  MacFacts: {
    Volunteers: boolean;
    AccessLevel: string;
    Window: string;
    KnownGood: string;
    Kernel: string;
    Agent: string;
    LastSeen: string;
    Reason: string;
    Queued: number;
    LabAgent: string;
    UpdateLine: string;
    Cable: string;
    NoHardReset: string;
    Counted: string;
    Marked: boolean;
    DeviceID: string;
    WindowPending: string;
    SitePaused: boolean;
    Availability: Schemas["AvailabilityEditor"] | null;
  };
  MacHandle: {
    handle?: string;
    state: string;
    words: string;
  };
  MacIntervals: {
    name: string;
    intervals: Schemas["FleetInterval"][] | null;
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
  MacPageData: {
    Tab: string;
    Flash: string;
    Mac: Schemas["MacRow"];
    Path: string;
    Back: string;
    BackLabel: string;
    Team: boolean;
    Maintainer: boolean;
    Admin: boolean;
    MayCount: boolean;
    MayUpdate: boolean;
    Stream: string;
    Changes: string;
    Facts: Schemas["MacFacts"];
    Jobs: Schemas["MacJobRow"][] | null;
    Hands: string;
    MacOSWait: string;
    Fence: Schemas["LiveFence"] | null;
    Live: Schemas["LiveData"] | null;
    Leases: Schemas["RecordShownLine"][] | null;
    MacRecord: Schemas["RecordShownLine"][] | null;
    Audit: Schemas["RecordShownLine"][] | null;
    Exec: Schemas["RecordShownLine"][] | null;
    ShowAudit: boolean;
  };
  MacPerf: {
    macos_version?: string;
    older_build?: string;
    name: string;
    kind: string;
    chip: string;
    release: string;
    overall: number | null;
    trend_from?: string;
    rerun?: string;
  };
  MacRow: {
    globe?: Schemas["GlobePlace"];
    hands_job?: string;
    publish_compare?: string;
    at_mac?: string;
    lent?: boolean;
    acts: Schemas["MacActsShown"];
    hours: boolean;
    kernel: string;
    job: string;
    since: string;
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
    chip: string;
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
  MacSignedIn: {
    id: number;
    model: string;
    since: string;
    reports: string;
  };
  MacWindowBody: {
    device_id: string;
    resume?: boolean;
    mode?: string;
    day?: string[];
    days?: string;
    from?: string;
    to?: string;
    always?: boolean;
    remove?: string;
    replace_always?: boolean;
    replace?: boolean;
  };
  MacsRow: {
    row: string;
    slots: Schemas["MacsSlot"][] | null;
  };
  MacsShown: {
    globe_people?: Schemas["GlobePerson"][];
    globe_me?: Schemas["GlobeProfile"];
    enroll?: boolean;
    lend?: boolean;
    timeline: Schemas["FleetTimeline"];
    latency: Schemas["BootLatency"];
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
  MaintainerRow: {
    PublicID: string;
    Uploaded: string;
    Href: string;
    Model: string;
    Label: string;
    Kernel: string;
    BuildID: string;
    Build: Schemas["BuildView"] | null;
    Counts: Schemas["Counts"];
    Verified: boolean;
    Mac: Schemas["MacHandle"] | null;
    Short: string;
    Hidden: boolean;
    Arrived: Schemas["ArrivedView"];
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
  MatrixGroup: {
    Row: Schemas["MatrixRowView"];
    HistoryID: string;
    Builds: Schemas["MatrixRowView"][] | null;
  };
  MatrixPage: {
    Group: string;
    Views: Schemas["ViewLink"][] | null;
    Bar: Schemas["FilterBarView"];
    ByModel: boolean;
    Card: string;
    Empty: boolean;
    Any: boolean;
    Matrix: Schemas["MatrixView"];
    Legend: Schemas["LegendView"];
  };
  MatrixRowView: {
    Summary: boolean;
    History: boolean;
    Board: string;
    Stack: string;
    Version: string;
    BuildID: string;
    Href: string;
    Name: string;
    Meta: string;
    Build: string;
    ToggleID: string;
    Builds: number;
    Cells: Schemas["CellView"][] | null;
  };
  MatrixView: {
    Grouped: boolean;
    Features: Schemas["FeatureHead"][] | null;
    Groups: Schemas["MatrixGroup"][] | null;
  };
  MeAnswer: {
    signed_in: boolean;
    person: Schemas["MePerson"] | null;
    role: string;
    marks: Schemas["MeMarks"];
    sections: Schemas["MeSection"][] | null;
    leases: Schemas["MeLease"][] | null;
    macs: Schemas["MeMac"][] | null;
  };
  MeLease: {
    mac: string;
    holder: string;
    expires: string;
    extended: boolean;
    job?: string;
  };
  MeMac: {
    name: string;
    may: string[] | null;
  };
  MeMarks: {
    m_team: boolean;
    leave_to_lend: boolean;
    volunteer: boolean;
  };
  MePage: {
    handle: string;
    kind: string;
    allows: string;
    terms: Schemas["ChangedTerms"] | null;
    tokens: Schemas["MeToken"][] | null;
    count: number;
    cap: number;
    periods: Schemas["MePeriod"][] | null;
    end_all: string;
    macs: Schemas["MacSignedIn"][] | null;
    counted: boolean;
    forget_asked: string;
    forget_by: string;
  };
  MePeriod: {
    value: string;
    label: string;
    default: boolean;
  };
  MePerson: {
    account_id: number;
    handle: string;
  };
  MeSection: {
    name: string;
    pages: string[] | null;
  };
  MeToken: {
    id: number;
    name: string;
    made: string;
    expires: string;
    period: string;
    last_used: string;
    address: string;
    expired: boolean;
    never: boolean;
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
  ModelConfiguration: {
    CPUCores?: number;
    GPUCores?: number;
    Bin: string;
    BoardHistory?: boolean;
    History: Schemas["ModelPoint"][] | null;
    Packages: Schemas["ModelPackage"][] | null;
  };
  ModelEvidence: {
    Feature: string;
    State: string;
    Tentative: string;
    Measurement: string;
    Verified: boolean;
    Sources: string[] | null;
  };
  ModelFeature: {
    ID: string;
    Name: string;
    Layer: string;
    Href: string;
    Expected: Schemas["ExpectedView"][] | null;
    Cells: Schemas["CellView"][] | null;
  };
  ModelPackage: {
    Version: string;
    Kernel: string;
    History: Schemas["ModelPoint"][] | null;
  };
  ModelPage: {
    Name: string;
    Chip: string;
    Generation: string;
    SoC: string;
    Board: string;
    Configurations: Schemas["ConfigurationView"][] | null;
    Features: Schemas["ModelFeature"][] | null;
    Legend: Schemas["LegendView"];
    Scores: Schemas["ScoreRowView"][] | null;
    Performance: Schemas["PerfModelLink"][] | null;
    PerformanceHref: string;
    Reports: Schemas["RunView"][] | null;
  };
  ModelPoint: {
    Day: string;
    Reports: number;
    Verified: number;
    Latest: string;
    Evidence: Schemas["ModelEvidence"][] | null;
  };
  ModelRow: {
    Board: string;
    Href: string;
    Name: string;
    Chip: string;
    SoC: string;
    Labels: string;
    Reports: number;
  };
  ModelRun: {
    StartupFirmware?: string;
    CPUCores?: number;
    GPUCores?: number;
    CPUSource?: string;
    GPUSource?: string;
    CoreConflict?: boolean;
    ID: string;
    Day: string;
    Kernel: string;
    Package: string;
    Omarchy: string;
    Tool: string;
    Aura?: string;
    UBoot?: string;
    BootPackage?: string;
    Verified: boolean;
  };
  ModelSupport: {
    Board: string;
    Name: string;
    SoC: string;
    Bin: string;
    ReferenceSince: string;
    Installer?: string;
    Configurations?: Schemas["ModelConfiguration"][];
    Runs: Schemas["ModelRun"][] | null;
    History: Schemas["ModelPoint"][] | null;
    Packages: Schemas["ModelPackage"][] | null;
  };
  ModelsPage: {
    Today: string;
    Agreement: number;
    Channels: Schemas["ChannelKernel"][] | null;
    Support: Schemas["ModelSupport"][] | null;
    Tested: number;
    Boards: number;
    TestedWords: string;
    Untested: string;
    Lineup: Schemas["LineupRowView"][] | null;
    Models: Schemas["ModelRow"][] | null;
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
  OptionView: {
    Value: string;
    Words: string;
    Selected: boolean;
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
  PerfAddedLine: {
    Name: string;
    Unit: string;
    Release: string;
    Adds: string;
    Omarchy: string;
    MacOS: string;
    Ratio: string;
    APIDiffers: string;
    Macs: number;
  };
  PerfCellView: {
    Value: string;
    Figure: Schemas["PerfFigureView"];
    Reason: string;
    Current: boolean;
  };
  PerfChannelRequest: {
    mac: string;
    channel: string;
  };
  PerfChannelRun: {
    mac: string;
    channel: string;
    release: string;
    packages: Schemas["ReleasePackage"][] | null;
    bench: string;
    missing: number;
    waiting?: string;
  };
  PerfCohortView: {
    Version: string;
    Build: string;
    Measured: string;
    Macs: string;
    Note: string;
  };
  PerfColumnHead: {
    Kernel: string;
    Verdict: string;
    NoVerdict: boolean;
    Current: boolean;
    Macs: string;
    Differs: string;
    Changed: string;
  };
  PerfConfigPage: {
    Charts: Schemas["PerfExport"][] | null;
    Name: string;
    Board: string;
    Cores: string;
    Chip: string;
    BackHref: string;
    ModelHref: string;
    Picker: Schemas["PerfPickerView"];
    Kinds: string;
    SSD: string;
    VolunteerHeadline: boolean;
    VolunteersHidden: boolean;
    Comparison: Schemas["PerfCohortView"] | null;
    Older: Schemas["PerfCohortView"][] | null;
    Release: Schemas["PerfRelease"] | null;
    MacOS: string;
    Measured: boolean;
    Overall: Schemas["PerfFigureView"];
    Tiles: Schemas["PerfTileView"][] | null;
    Gaps: Schemas["PerfGapView"][] | null;
    MoreGaps: number;
    TrendFrom: string;
    Columns: Schemas["PerfColumnHead"][] | null;
    Span: number;
    Sections: Schemas["PerfSectionView"][] | null;
    OlderHref: string;
    FewerHref: string;
    Packages: string[] | null;
    Stacks: Schemas["PerfStackRow"][] | null;
    OmarchyOnly: Schemas["PerfOnlyLine"][] | null;
    Added: Schemas["PerfAddedLine"][] | null;
    DataHref: string;
  };
  PerfConfigRowView: {
    Name: string;
    Board: string;
    Cores: string;
    Href: string;
    Kinds: string;
    SSD: string;
    MacOS: string;
    Of: string;
    VolunteerOnly: boolean;
    Measured: boolean;
    Overall: Schemas["PerfFigureView"];
    Categories: Schemas["PerfFigureView"][] | null;
    Waiting: string;
    LendHref: string;
    Lend: string;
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
    trend?: number;
    name: string;
    figure: number | null;
    coverage: Schemas["PerfCoverage"];
    excluded: Schemas["PerfExcluded"][] | null;
  };
  PerfExportComparison: {
    overall_way?: string;
    trend_from?: string;
    overall_trend?: number;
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
    base_change?: number;
    unlike?: boolean;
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
  PerfFamilyView: {
    Name: string;
    Count: string;
    Open: boolean;
    Median: Schemas["PerfFigureView"];
    Rows: Schemas["PerfConfigRowView"][] | null;
  };
  PerfFigureView: {
    Has: boolean;
    Text: string;
    Colour: string;
    Width: string;
    Trend: string;
  };
  PerfGapView: {
    Category: string;
    Name: string;
    Where: string;
    WhereHref: string;
    API: string;
    Of: string;
    Figure: Schemas["PerfFigureView"];
    Reason: string;
    Trend: string;
  };
  PerfLicense: {
    id: string;
    url: string;
  };
  PerfLineView: {
    Key: string;
    Group: string;
    Name: string;
    Unit: string;
    API: string;
    MacOS: string;
    Cells: Schemas["PerfCellView"][] | null;
    Volunteer: Schemas["PerfVolunteerLine"] | null;
  };
  PerfModelLink: {
    Cores: string;
    Href: string;
    Of: string;
    Overall: Schemas["PerfFigureView"];
  };
  PerfOnlyCell: {
    Value: string;
    Change: string;
    Current: boolean;
  };
  PerfOnlyLine: {
    Name: string;
    Unit: string;
    Cells: Schemas["PerfOnlyCell"][] | null;
  };
  PerfOption: {
    Value: string;
    Label: string;
    Selected: boolean;
  };
  PerfPage: {
    Charts: Schemas["PerfExport"][] | null;
    Picker: Schemas["PerfPickerView"];
    Release: Schemas["PerfRelease"] | null;
    Categories: string[] | null;
    Span: number;
    Gaps: Schemas["PerfGapView"][] | null;
    MoreGaps: number;
    Families: Schemas["PerfFamilyView"][] | null;
    DataHref: string;
  };
  PerfPickerView: {
    Action: string;
    Sets: Schemas["PerfOption"][] | null;
    Releases: Schemas["PerfOption"][] | null;
    Volunteers: boolean;
    Older: boolean;
  };
  PerfRelease: {
    key: string;
    kernel: string;
    verdict: string;
    position: number;
  };
  PerfRerunRequest: {
    mac: string;
    release: string;
  };
  PerfSectionView: {
    ID: string;
    Name: string;
    Open: boolean;
    Figure: Schemas["PerfFigureView"];
    Of: string;
    Count: string;
    Coverage: string;
    Excluded: string;
    Lines: Schemas["PerfLineView"][] | null;
  };
  PerfStackRow: {
    Kernel: string;
    Versions: string[] | null;
  };
  PerfTileView: {
    ID: string;
    Name: string;
    Worst: string;
    Coverage: string;
    Figure: Schemas["PerfFigureView"];
  };
  PerfVolunteerLine: {
    ID: string;
    Label: string;
    MacOS: string;
    Cells: Schemas["PerfCellView"][] | null;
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
    may_make_maintainer: boolean;
    may_remove_maintainer: boolean;
    may_mark_team: boolean;
    may_raise_cap: boolean;
    may_unblock: boolean;
    account_id: number;
    handle: string;
    kind: string;
    you: boolean;
    twin: boolean;
    macs: string[] | null;
    enrollments: Schemas["LentEnrollment"][] | null;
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
    enrollments: Schemas["LentEnrollment"][] | null;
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
  RegressionRow: {
    Feature: string;
    FeatureHref: string;
    FeatureName: string;
    Layer: string;
    Board: string;
    BoardHref: string;
    Model: string;
    Stack: string;
    On: string;
    PassHref: string;
    PassWords: string;
    Runs: Schemas["RunLinksView"];
    Issue: Schemas["IssueView"] | null;
  };
  RegressionView: {
    Href: string;
    Title: string;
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
  ReleaseAsking: {
    Action: string;
    Sentence: string;
    Back: string;
    Fields: Schemas["Field"][] | null;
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
  ReleaseMacRow: {
    PassedRun: string;
    MayPromote: boolean;
    ID: string;
    Mac: string;
    Configuration: string;
    Chip: string;
    Run: string;
    RunPath: string;
    RunWords: string;
    RunOutcome: string;
    Runs: number;
    Promoted: string;
    Mark: string;
    PromoteAction: string;
    Never: string;
  };
  ReleaseOpen: {
    Kernel: string;
    Packages: Schemas["ReleasePackage"][] | null;
    ApprovedBy: string[] | null;
    Coverage: string;
    Macs: Schemas["ReleaseMacRow"][] | null;
    Warnings: string[] | null;
    History: Schemas["VerdictLine"][] | null;
    VerdictAction: string;
    Record: boolean;
    Change: boolean;
    Revoke: boolean;
    Told: string;
    Asking: Schemas["ReleaseAsking"] | null;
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
  ReleaseRow: {
    Name: string;
    Path: string;
    FrozenBy: string;
    FrozenAt: string;
    State: Schemas["StateBadge"];
    StateDay: string;
    Coverage: string;
    Promoted: string;
    Sets: Schemas["ReleaseSet"][] | null;
    Open: Schemas["ReleaseOpen"] | null;
  };
  ReleaseSet: {
    Name: string;
    Path: string;
  };
  ReleaseVerdict: {
    time: string;
    state: string;
    note: string;
    account_id?: number;
    handle: string;
    warnings?: string[];
  };
  ReleasesData: {
    Refused: string;
    Rows: Schemas["ReleaseRow"][] | null;
  };
  ReportArrived: {
    job: string;
    asked: string;
    mac: string;
    queued: string;
  };
  ReportCheck: {
    ID: string;
    StatusClass: string;
    StatusLabel: string;
    Classified: boolean;
    Unconfirmed: boolean;
    Outcome: string;
    OutcomeWords: string;
    State: string;
    Feature: string;
    FeatureHref: string;
    Layer: string;
    Regression: Schemas["RegressionView"] | null;
    Issue: Schemas["IssueView"] | null;
    Score: Schemas["ScoreView"] | null;
    Evidence: string;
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
  ReportPackage: {
    Name: string;
    Version: string;
  };
  ReportPage: {
    CPUCores?: number;
    GPUCores?: number;
    CPUSource?: string;
    GPUSource?: string;
    CoreConflict?: boolean;
    Title: string;
    PublicID: string;
    Model: string;
    Verified: boolean;
    Chip: string;
    SoC: string;
    Board: string;
    Storage: string;
    Kernel: string;
    Stack: string;
    CandidateSet: string;
    CandidateHref: string;
    Build: Schemas["BuildView"] | null;
    Image: string;
    Distro: string;
    BootLoader: string;
    Encryption: string;
    ToolName: string;
    ToolVersion: string;
    CatalogueVersion: string;
    Uploaded: string;
    Counts: Schemas["Counts"];
    Unattended: boolean;
    ByLab: boolean;
    Packages: Schemas["ReportPackage"][] | null;
    Sections: Schemas["ReportSection"][] | null;
    Inventory: Schemas["InventoryView"] | null;
    ModelHref: string;
    Mac: Schemas["MacHandle"] | null;
    Hidden: boolean;
  };
  ReportSection: {
    Name: string;
    Checks: Schemas["ReportCheck"][] | null;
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
  ReportedGroup: {
    Outcome: string;
    Title: string;
    Gaps: Schemas["GapRow"][] | null;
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
  ReportsPage: {
    Bar: Schemas["FilterBarView"];
    Count: string;
    Any: boolean;
    Reports: Schemas["RunView"][] | null;
    Every?: Schemas["EveryReport"];
  };
  RunLink: {
    Name: string;
    Href: string;
    Title: string;
  };
  RunLinksView: {
    Links: Schemas["RunLink"][] | null;
    More: number;
  };
  RunView: {
    PublicID: string;
    Uploaded: string;
    Href: string;
    Model: string;
    Label: string;
    Kernel: string;
    BuildID: string;
    Build: Schemas["BuildView"] | null;
    Counts: Schemas["Counts"];
    Verified: boolean;
    Mac: Schemas["MacHandle"] | null;
  };
  ScoreRowView: {
    Benchmark: string;
    BenchmarkName: string;
    Suite: string;
    Board: string;
    Stack: string;
    Version: string;
    BuildID: string;
    ModelHref: string;
    Model: string;
    Chip: string;
    Capacity: string;
    Label: string;
    Share: string;
    Score: string;
    ScoreHref: string;
    Range: string;
    Unit: string;
    MacOS: string;
    MacOSConditions: string;
    MacOSGap: string;
    Machines: number;
    Runs: string;
    Verified: boolean;
    Tools: string;
  };
  ScoreView: {
    Value: string;
    Unit: string;
    Tool: string;
    Suite: string;
    Compare: string;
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
  SelectView: {
    Key: string;
    Label: string;
    Options: Schemas["OptionView"][] | null;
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
  SleepDefault: {
    SoC: string;
    Firmware: string;
    State: string;
    Reason: string;
    ByCPU?: {
      [member: string]: string;
    };
  };
  Source: {
    input: string;
    repo: string;
    ref?: string;
    sha: string;
  };
  StateBadge: {
    Class: string;
    Words: string;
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
  Swatch: {
    State: string;
    Glyph: string;
    Words: string;
  };
  TermsShown: {
    body: string;
    line: string;
    date: string;
    sha256: string;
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
  TipView: {
    State: string;
    Swatch: string;
    Glyph: string;
    Meaning: string;
    Confidence: string;
    Heading: string;
    Lines: string[] | null;
  };
  TokenBody: {
    name: string;
    period?: string;
  };
  TokenMade: {
    name: string;
    secret: string;
    expires: string;
  };
  UnclaimedRow: {
    Compatible: string;
    Outcome: string;
    FeatureHref: string;
    FeatureName: string;
    What: string;
    Chips: string;
    Models: string;
    Machines: number;
    Runs: Schemas["RunLinksView"];
    Issue: Schemas["IssueView"] | null;
  };
  VerdictLine: {
    State: Schemas["StateBadge"];
    By: string;
    When: string;
    Note: string;
  };
  VerdictRequest: {
    state: string;
    note: string;
    confirm?: boolean;
  };
  ViewLink: {
    Value: string;
    Label: string;
    Href: string;
    Current: boolean;
  };
  WebCheck: {
    id: string;
    evidence?: string;
  };
  WebChecks: {
    report_deleted?: Schemas["WebDeletion"];
    regressions?: Schemas["WebCheck"][];
    fixed?: Schemas["WebCheck"][];
    allowed?: Schemas["WebCheck"][];
    lab_boot?: Schemas["WebCheck"][];
    tool: string;
    pass: number;
    fail: number;
    skip: number;
    compared_to?: string;
    report_id?: string;
    report_state?: string;
    publish_note?: string;
  };
  WebCompare: {
    before: string;
    after: string;
    tier: string;
    macos?: boolean;
    hands?: boolean;
  };
  WebComparison: {
    before: string;
    after: string;
    regressed: number;
    fixed: number;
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
  WebDeletion: {
    by: string;
    time: string;
  };
  WebJob: {
    what: string;
    kind: string;
    spec: Schemas["WebSpec"];
    result: Schemas["WebResult"];
    id: string;
    state: string;
    outcome?: string;
    created: string;
    maintainer?: string;
    updated: string;
    events: Schemas["JobEvent"][] | null;
    summary?: string;
    under_lease?: boolean;
    without_lease?: boolean;
    retry_of?: string;
  };
  WebKernelEvent: {
    kind: string;
    source: string;
    line: string;
  };
  WebResult: {
    tests?: Schemas["WebTestResult"][];
    kernel_events?: Schemas["WebKernelEvent"][];
    compare?: Schemas["WebComparison"];
    omt?: Schemas["WebChecks"];
    booted: boolean;
    boot_seconds?: number;
    fell_back?: boolean;
    recovery?: string[];
    new_error_lines?: string[];
    logs?: string[];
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
  WebSpec: {
    tests?: Schemas["WebTest"][];
    compare?: Schemas["WebCompare"];
    device: string;
    kernel?: string;
    source?: string;
    build?: string;
    cmdline?: string;
    boot_timeout_sec?: number;
  };
  WebTest: {
    name: string;
    gui?: boolean;
  };
  WebTestResult: {
    name: string;
    passed: boolean;
    exit_code: number;
    seconds: number;
    timed_out?: boolean;
    skipped?: boolean;
    error?: string;
    tail?: string;
    files?: string[];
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
  /** Aurora support with the Verified runs behind each result. */
  "GET /api/aurora": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["AuroraPage"];
  };
  /** The boot form as it shows the viewer: the Macs they may boot a kernel on, and what it offers them. */
  "GET /api/boot": {
    params: Record<string, never>;
    query: {
      mac?: string;
    };
    body: undefined;
    answer: Schemas["BootData"];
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
  /** A build's log: all of it, with tail=1 the last 64 KiB, or with offset what it holds from that byte on, with where it now ends (X-Log-Offset) and the build's state (X-Build-State). With wait, in seconds, an answer with nothing new is held until there is more or the build ends. */
  "GET /api/builds/{id}/log": {
    params: {
      id: string;
    };
    query: {
      offset?: string;
      wait?: string;
      tail?: string;
    };
    body: undefined;
    answer: string;
  };
  /** The candidate sets, each with its results and the lab's verdict. */
  "GET /api/candidates": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["CandidatesPage"];
  };
  /** One candidate set, with its runs. */
  "GET /api/candidates/{set}": {
    params: {
      set: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["CandidatePage"];
  };
  /** The Compares, the newest first. */
  "GET /api/compares": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["ComparesPage"];
  };
  /** A Compare with its results. Only Maintainers see an unpublished Compare and may publish it. */
  "GET /api/compares/{id}": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["ComparePage"];
  };
  /** What the exports hold, and where reports are uploaded. */
  "GET /api/data": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["DataPage"];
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
  /** Every feature of the catalogue with its results. */
  "GET /api/features": {
    params: Record<string, never>;
    query: {
      model?: string;
      build?: string;
    };
    body: undefined;
    answer: Schemas["FeaturesPage"];
  };
  /** One feature, with its results per model. */
  "GET /api/features/{id}": {
    params: {
      id: string;
    };
    query: {
      model?: string;
      build?: string;
    };
    body: undefined;
    answer: Schemas["FeaturePage"];
  };
  /** The Macs a Volunteer lends, for Fleet. */
  "GET /api/fleet-own": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["MyMacs"];
  };
  /** The kernel gaps: open regressions, reported gaps, unclaimed results and what the catalogue lacks. */
  "GET /api/gaps": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["GapsPage"];
  };
  /** The home page: the install line, and each model's latest results with its builds under it. */
  "GET /api/home": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["HomePage"];
  };
  /** The Releases, each with its verdict. */
  "GET /api/installed": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["Release"][];
  };
  /** The Jobs page, newest first, without logs. */
  "GET /api/job-list": {
    params: Record<string, never>;
    query: {
      device?: string;
    };
    body: undefined;
    answer: Schemas["ListedJob"][];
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
  /** A job's complete event log. */
  "GET /api/jobs/{id}/log": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: string;
  };
  /** A job and its actions, with up to 256 events from offset or the latest events. Resume at next. */
  "GET /api/jobs/{id}/view": {
    params: {
      id: string;
    };
    query: {
      offset?: string;
    };
    body: undefined;
    answer: Schemas["JobShown"];
  };
  /** Lend a Mac as its page shows the viewer: the terms and the install line; signed in, leave to lend and the cap, or the Request to lend that waits or was declined, and the models to ask for. */
  "GET /api/lend": {
    params: Record<string, never>;
    query: {
      model?: string;
    };
    body: undefined;
    answer: Schemas["LendPage"];
  };
  /** The confirmation of lending a Mac before a code is typed: the terms, and whether the lab is in Preview and lends no Mac. */
  "GET /api/lend/confirm": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["LendConfirmOpened"];
  };
  /** Macs by Chip: every Mac, or with show=leased those the viewer leases, as the Macs page groups them, and the Macs waiting for a person. With globe=live include location, host and assignment source when available. With globe=1 also include playback history. */
  "GET /api/macs": {
    params: Record<string, never>;
    query: {
      show?: string;
      globe?: string;
    };
    body: undefined;
    answer: Schemas["MacsShown"];
  };
  /** A Mac's page as it shows the viewer: one of its tabs, the Overview, the live view or its records, with what the viewer may do there. */
  "GET /api/macs/{name}": {
    params: {
      name: string;
    };
    query: {
      tab?: string;
      logs?: string;
    };
    body: undefined;
    answer: Schemas["MacPageData"];
  };
  /** The compatibility matrix as its page shows it, with its filters. */
  "GET /api/matrix": {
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
    answer: Schemas["MatrixPage"];
  };
  /** Who the caller is to the lab: the person, their role with Admin and Maintainer told apart, their marks, their own Leases, the sections they may open and what they may do on each Mac they see now. Signed out, it says so. Never cached. */
  "GET /api/me": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["MeAnswer"];
  };
  /** The viewer's own account as their page shows it: their kind and what it lets them do, the changed terms their Macs wait for, their Lab tokens (never a secret), the periods a new one may have, the sentence of End all access, the Macs signed in as them and their request to be forgotten. Browser sessions are the web's own. */
  "GET /api/me/account": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["MePage"];
  };
  /** Every model the lab has results of, and those it has none of. */
  "GET /api/models": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["ModelsPage"];
  };
  /** One model, with its results. */
  "GET /api/models/{board}": {
    params: {
      board: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["ModelPage"];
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
  /** Each Mac against macOS, and the Performance reruns offered to the viewer. */
  "GET /api/perf/macs": {
    params: Record<string, never>;
    query: {
      set?: string;
      volunteers?: string;
    };
    body: undefined;
    answer: Schemas["MacPerf"][];
  };
  /** Performance as its page shows it: Omarchy against macOS per Configuration, for one Benchmark set and Release. */
  "GET /api/performance": {
    params: Record<string, never>;
    query: {
      set?: string;
      release?: string;
      volunteers?: string;
      older?: string;
    };
    body: undefined;
    answer: Schemas["PerfPage"];
  };
  /** One Configuration's performance, as its page shows it. */
  "GET /api/performance/{board}/{cores}": {
    params: {
      board: string;
      cores: string;
    };
    query: {
      set?: string;
      release?: string;
      volunteers?: string;
      older?: string;
    };
    body: undefined;
    answer: Schemas["PerfConfigPage"];
  };
  /** The Releases as their page shows the viewer, one opened in place: its Macs, its verdict history and what the viewer may record or promote. */
  "GET /api/releases": {
    params: Record<string, never>;
    query: {
      open?: string;
    };
    body: undefined;
    answer: Schemas["ReleasesData"];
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
  /** The filtered runs and, for Maintainers, every report. */
  "GET /api/results/reports": {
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
    answer: Schemas["ReportsPage"];
  };
  /** A report with catalogue words and evidence. Only Maintainers see a Hidden report. */
  "GET /api/results/reports/{id}": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["ReportPage"];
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
  /** The Volunteer's terms as shipped: their text, their one line, their date and the sha256 of the text. */
  "GET /api/terms": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["TermsShown"];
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
  /** Cancel a build. A person asks twice: without confirm a build still open is not canceled, and the answer is the sentence to confirm. A Lab token's cancel is done at once. */
  "POST /api/builds/{id}/cancel": {
    params: {
      id: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"] | undefined;
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Queue a Compare. */
  "POST /api/compares": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["CompareRequest"];
    answer: Schemas["Job"];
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
  /** Hard reset the Mac, or prove a port (left, middle or right). */
  "POST /api/devices/{name}/reset": {
    params: {
      name: string;
    };
    query: {
      prove?: string;
    };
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
  /** Cancel a job. With queued=true undo only while it waits. */
  "POST /api/jobs/{id}/cancel": {
    params: {
      id: string;
    };
    query: {
      queued?: string;
    };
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
  /** Open the code `lab lend` shows: the Mac to confirm, with the name the lab suggests and the account it is signed in as now when that is another's; or, for a person without leave to lend, their Request to lend (the waiting `lab lend` is told so). Refused with why: at the cap, asked to be forgotten, the Mac's key another Mac's, or a code unknown (422; wrong codes are limited, 429). */
  "POST /api/lend/confirm": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["LendCodeBody"];
    answer: Schemas["LendToConfirm"] | Schemas["LendAskFirst"];
  };
  /** Approve lending the Mac a code opened, under a name, accepting the terms by their sha256: its Join command goes to the waiting `lab lend`, stored only while the session that asks still counts. A Mac signed in as another person is replaced only when the approval names that same sign-in. */
  "POST /api/lend/confirm/approve": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["LendApproveBody"];
    answer: Schemas["LendConfirmDone"];
  };
  /** Cancel lending the Mac a code opened: nothing changes, and the waiting `lab lend` is told. */
  "POST /api/lend/confirm/cancel": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["LendCodeBody"];
    answer: Schemas["LendConfirmDone"];
  };
  /** Send a Request to lend, for a model of the list, with a note and a contact if one wishes. */
  "POST /api/lend/request": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["LendRequestBody"];
    answer: Schemas["FormDone"];
  };
  /** Withdraw one's waiting Request to lend. It asks twice. */
  "POST /api/lend/request/withdraw": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Restart a consenting Lab-owned Mac into the other OS under the Maintainer's own Lease. */
  "POST /api/macs/{name}/boot": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["FleetBootBody"];
    answer: Schemas["FormDone"];
  };
  /** Set or clear a Fleet location and GitHub avatar for this enrollment, by its Volunteer or a Maintainer for a Lab-owned Mac. */
  "POST /api/macs/{name}/globe": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["GlobeBody"];
    answer: Schemas["FormDone"];
  };
  /** Hard reset a Mac. Send the returned sentence as confirm to restart it. */
  "POST /api/macs/{name}/hard-reset": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["FormAsked"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** An Admin's change of a Volunteer's Mac's Availability window, as the Mac's page makes it: device_id is the enrollment the page showed, and a Mac enrolled again since is not changed. */
  "POST /api/macs/{name}/window": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["MacWindowBody"];
    answer: Schemas["FormDone"];
  };
  /** End all access for oneself: every session, Lab token, unused Join command and Lease of the person's ends, and the web is told of the cut. It asks twice. */
  "POST /api/me/end-all-access": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Ask to be forgotten: a Maintainer erases what the lab keeps of the person within 30 days. Asked before, it is refused (409) with the day. It asks twice. */
  "POST /api/me/forget": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Set or remove the signed-in M team member's own location and GitHub portrait, independent of Macs and Leases. */
  "POST /api/me/globe": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["GlobeProfile"];
    answer: Schemas["FormDone"];
  };
  /** Sign a Mac signed in as oneself out: its runs are Community runs from then on. It asks twice. */
  "POST /api/me/macs/{signin}/sign-out": {
    params: {
      signin: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Sign out everywhere: every session of the person's, this one too, is cut, and the web is told of it in its cuts. Lab tokens go on working. It asks twice. */
  "POST /api/me/sign-out-everywhere": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Make a Lab token: a name of one line up to 64 characters without a double quote, and a period of 30, 90 or 365 days unused, or never (90 for none); up to 10 a person. Its secret is in this answer and nowhere else. It is made only while the session that asks still counts and its person is not Blocked, in the one transaction: otherwise nothing is made and the answer is the Web pass's refusal. */
  "POST /api/me/tokens": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["TokenBody"];
    answer: Schemas["TokenMade"];
  };
  /** Renew one's expired Lab token for its period from now: the same secret works again. One not expired stays as it is. It is renewed only while the session that asks still counts and its person is not Blocked, in the one transaction. */
  "POST /api/me/tokens/{token}/renew": {
    params: {
      token: string;
    };
    query: Record<string, never>;
    body: undefined;
    answer: Schemas["FormDone"];
  };
  /** Revoke one's Lab token: it stops on its next request, and its open streams end. It asks twice. */
  "POST /api/me/tokens/{token}/revoke": {
    params: {
      token: string;
    };
    query: Record<string, never>;
    body: Schemas["ConfirmBody"];
    answer: Schemas["FormAsked"] | Schemas["FormDone"];
  };
  /** Accept the lab's changed terms for all of one's Macs that wait for them: each one's row keeps the sha256 of the text and the time, its record says so, and each takes from the lab again. Send the sha256 shown as accept_terms. Refused (409) when the terms changed again or none waits. */
  "POST /api/my-macs/accept-terms": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["AcceptTermsBody"];
    answer: Schemas["FormDone"];
  };
  /** One's own Mac leaves the lab. Send the device_id shown with the Mac again with confirm. */
  "POST /api/my-macs/{name}/leave": {
    params: {
      name: string;
    };
    query: Record<string, never>;
    body: Schemas["EnrollmentBody"];
    answer: Schemas["EnrollmentAsked"] | Schemas["FormDone"];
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
  /** End the enrollment of a Mac the person lends. Send the device_id shown with the Mac again with confirm. */
  "POST /api/people/{id}/enrollments/{mac}/end": {
    params: {
      id: string;
      mac: string;
    };
    query: Record<string, never>;
    body: Schemas["EnrollmentBody"];
    answer: Schemas["EnrollmentAsked"] | Schemas["FormDone"];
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
  /** Measure what a channel of Omarchy's package repository ships now on a Mac, as scheduled Performance runs of its Channel snapshot. */
  "POST /api/perf/channel": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["PerfChannelRequest"];
    answer: Schemas["PerfChannelRun"];
  };
  /** Queue a Performance rerun. */
  "POST /api/perf/rerun": {
    params: Record<string, never>;
    query: Record<string, never>;
    body: Schemas["PerfRerunRequest"];
    answer: Schemas["Job"];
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
  "GET /api/aurora": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/boot": { credential: "Web pass", media: "json", relay: true, tells: [] },
  "GET /api/builds": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/builds/{id}": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/builds/{id}/files/{name}": { credential: "either", media: "bytes", relay: true, tells: [] },
  "GET /api/builds/{id}/log": { credential: "either", media: "text", relay: true, tells: ["X-Log-Offset", "X-Build-State"] },
  "GET /api/candidates": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/candidates/{set}": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/compares": { credential: "Web pass", media: "json", relay: true, tells: [] },
  "GET /api/compares/{id}": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/data": { credential: "none", media: "json", relay: true, tells: [] },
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
  "GET /api/features": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/features/{id}": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/fleet-own": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/gaps": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/home": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/installed": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/job-list": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/jobs": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/jobs/{id}": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/jobs/{id}/files/{name...}": { credential: "either", media: "bytes", relay: true, tells: [] },
  "GET /api/jobs/{id}/log": { credential: "Web pass", media: "text", relay: true, tells: [] },
  "GET /api/jobs/{id}/view": { credential: "Web pass", media: "json", relay: true, tells: [] },
  "GET /api/lend": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/lend/confirm": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/macs": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/macs/{name}": { credential: "Web pass", media: "json", relay: true, tells: [] },
  "GET /api/matrix": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/me": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/me/account": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/models": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/models/{board}": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/my-macs": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/people": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/people/{id}": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/perf/macs": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/performance": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/performance/{board}/{cores}": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/releases": { credential: "Web pass", media: "json", relay: true, tells: [] },
  "GET /api/reports": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/reports/{id}": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/results/reports": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/results/reports/{id}": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/sets": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/sets/{name}": { credential: "either", media: "json", relay: true, tells: [] },
  "GET /api/sign-in/mac/{id}": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "GET /api/status": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/stream": { credential: "either", media: "stream", relay: false, tells: [] },
  "GET /api/terms": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/v1/aurora.json": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/v1/matrix.json": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/v1/performance.json": { credential: "none", media: "json", relay: true, tells: [] },
  "GET /api/v1/reports.json": { credential: "none", media: "json", relay: false, tells: [] },
  "GET /api/web/cuts": { credential: "the web's own pass", media: "json", relay: false, tells: [] },
  "PATCH /api/devices/{name}": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/builds/{id}/cancel": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/compares": { credential: "either", media: "json", relay: false, tells: [] },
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
  "POST /api/lend/confirm": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/lend/confirm/approve": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/lend/confirm/cancel": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/lend/request": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/lend/request/withdraw": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/macs/{name}/boot": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/macs/{name}/globe": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/macs/{name}/hard-reset": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/macs/{name}/window": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/me/end-all-access": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/me/forget": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/me/globe": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/me/macs/{signin}/sign-out": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/me/sign-out-everywhere": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/me/tokens": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/me/tokens/{token}/renew": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/me/tokens/{token}/revoke": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/my-macs/accept-terms": { credential: "Web pass", media: "json", relay: false, tells: [] },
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
  "POST /api/perf/channel": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/perf/rerun": { credential: "either", media: "json", relay: false, tells: [] },
  "POST /api/reports/{id}/delete": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/reports/{id}/hide": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/reports/{id}/show": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/sign-in/mac/{id}/approve": { credential: "Web pass", media: "json", relay: false, tells: [] },
  "POST /api/web/sessions/ended": { credential: "the web's own pass", media: "text", relay: false, tells: [] },
  "POST /api/web/sign-in": { credential: "the web's own pass", media: "json", relay: false, tells: [] },
};
