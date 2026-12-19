#!/usr/bin/env bash
# Headless AWDL smoke test for Omarchy Mac Lab (`lab run <device> --test awdl-smoke`).
# Verifies Broadcom brcmfmac AWDL capability, awdl0 bring-up, schedule record,
# and clean teardown without requiring a nearby Apple peer.
#
# Artifacts written to $MACLAB_OUT:
#   awdl-info.txt     board, kernel, PCI Wi-Fi, brcmfmac AWDL module params
#   probe.json        output of /usr/lib/omdrop/radio/probe --json
#   awdl0-link.txt    `ip -d link show awdl0` output
#   awdl-dmesg.txt    brcmfmac/awdl kernel log lines from current boot
#   discoverable.log  tail of /run/awdl-discoverable/log (on window failure)
#
# Optional env (for local runs; Mac Lab `lab run --test awdl-smoke` uses defaults):
#   AWDL_KERNEL_ONLY=1  verify kernel brcmfmac AWDL param only (skip userspace tools)
#   AWDL_TEST_WINDOW=0  skip the 20s omdrop-discoverable window check (default: 1)
set -uo pipefail

out=${MACLAB_OUT:-.}
sys=${AWDL_SYS_ROOT:-/sys}
lib=${AWDL_OMDROP_LIB:-/usr/lib/omdrop}
schedule_file=${AWDL_SCHEDULE_FILE:-/run/awdl-up.schedule}
discoverable_log=${AWDL_DISCOVERABLE_LOG:-/run/awdl-discoverable/log}
ip_bin=${AWDL_IP_BIN:-ip}
test_window=${AWDL_TEST_WINDOW:-1}
mkdir -p "$out"

fail=0
window_started=0
# Privacy: strip MAC, IPv6, and IPv4 addresses before emitting logs or artifacts.
redact() {
    python3 -c '
import re, sys
s = sys.stdin.read()
s = re.sub(r"(?i)\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b", "<mac>", s)
s = re.sub(r"(?i)\b(?:(?:[0-9a-f]{1,4}:){3,}[0-9a-f]{0,4}|[0-9a-f]{0,4}::[0-9a-f:]+)(?:/[0-9]{1,3})?", "<ip>", s)
s = re.sub(r"\b(?:\d{1,3}\.){3}\d{1,3}(?:/\d{1,2})?\b", "<ip>", s)
sys.stdout.write(s)
'
}
run_redacted() {
    local out_buf rc
    out_buf=$("$@" 2>&1)
    rc=$?
    if [[ -n $out_buf ]]; then
        printf '%s\n' "$out_buf" | redact
    fi
    return "$rc"
}
cleanup() {
    if [[ $window_started -eq 1 && -x $lib/omdrop-discoverable ]]; then
        "$lib/omdrop-discoverable" stop >/dev/null 2>&1 || true
    fi
    if command -v journalctl >/dev/null 2>&1; then
        journalctl -k -b 0 -o cat --no-pager 2>/dev/null \
            | grep -iE 'brcmfmac|awdl|4378|4387|4388' \
            | redact > "$out/awdl-dmesg.txt" || true
    fi
}
trap cleanup EXIT

{
    echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "kernel: $(uname -r)"
    echo "compatible: $(tr '\0' ' ' < /proc/device-tree/compatible 2>/dev/null || echo unknown)"
    echo "brcmfmac loaded: $([[ -d $sys/module/brcmfmac ]] && echo yes || echo no)"
    for p in awdl awdl_create_flags; do
        if [[ -r $sys/module/brcmfmac/parameters/$p ]]; then
            echo "sysfs param $p: $(cat "$sys/module/brcmfmac/parameters/$p" 2>/dev/null)"
        fi
    done
    echo "modinfo awdl params:"
    modinfo -F parm brcmfmac 2>/dev/null | grep -i awdl || echo "  (none)"
    echo "broadcom pci:"
    for dev in "$sys"/bus/pci/devices/*; do
        [[ -r $dev/vendor && -r $dev/class ]] || continue
        if [[ $(cat "$dev/vendor") == 0x14e4 && $(cat "$dev/class") == 0x0280* ]]; then
            echo "  ${dev##*/} vendor=$(cat "$dev/vendor") device=$(cat "$dev/device" 2>/dev/null)"
        fi
    done
} | tee "$out/awdl-info.txt"

# Gate by detected Broadcom Wi-Fi hardware, not M-series generation.
has_brcm=0
if [[ -d $sys/module/brcmfmac ]]; then
    has_brcm=1
else
    for dev in "$sys"/bus/pci/devices/*; do
        [[ -r $dev/vendor && -r $dev/class ]] || continue
        if [[ $(cat "$dev/vendor") == 0x14e4 && $(cat "$dev/class") == 0x0280* ]]; then
            has_brcm=1
            break
        fi
    done
fi

if [[ $has_brcm -eq 0 ]]; then
    echo "SKIP: no Broadcom Wi-Fi hardware detected (likely Apple N1)"
    exit 0
fi

# 1. Kernel/driver AWDL capability check.
has_param=0
if [[ -e $sys/module/brcmfmac/parameters/awdl ]]; then
    awdl_val=$(cat "$sys/module/brcmfmac/parameters/awdl" 2>/dev/null || echo "")
    if [[ $awdl_val =~ ^-?[0-9]+$ && $awdl_val -ne 0 ]]; then
        has_param=1
    else
        echo "FAIL: brcmfmac awdl parameter is '$awdl_val' (expected nonzero integer)"
        exit 1
    fi
elif [[ -e $sys/module/brcmfmac/parameters/awdl_create_flags ]]; then
    has_param=1
fi
if [[ $has_param -eq 0 ]]; then
    echo "FAIL: brcmfmac loaded without awdl / awdl_create_flags parameter"
    exit 1
fi
echo "PASS: brcmfmac exposes enabled AWDL parameter"

if [[ ${AWDL_KERNEL_ONLY:-0} == 1 ]]; then
    exit 0
fi

# 2. Userspace radio probe (required unless AWDL_KERNEL_ONLY=1).
if [[ ! -x $lib/radio/probe ]]; then
    echo "FAIL: missing required executable $lib/radio/probe (install brcmfmac-awdl-dkms)"
    exit 1
fi
if "$lib/radio/probe" --json > "$out/probe.json"; then
    cat "$out/probe.json"
    echo
    if python3 - "$out/probe.json" <<'PY'
import json, sys
with open(sys.argv[1]) as f:
    d = json.load(f)
errs = []
if d.get("backend") != "awdl":
    errs.append(f"backend={d.get('backend')!r} (expected 'awdl')")
if d.get("hardware") is not True:
    errs.append(f"hardware={d.get('hardware')!r} (expected True)")
missing = d.get("missing") or []
if missing:
    says = [m.get("say", str(m)) if isinstance(m, dict) else str(m) for m in missing]
    errs.append("missing=" + "; ".join(says))
if errs:
    print("FAIL: probe.json validation:", ", ".join(errs), file=sys.stderr)
    sys.exit(1)
PY
    then
        echo "PASS: radio/probe --json"
    else
        fail=1
    fi
else
    echo "FAIL: radio/probe --json exited $?"
    fail=1
fi

# 3. awdl0 bring-up, status, schedule record, and stale-schedule idempotency.
if [[ ! -x $lib/awdl-up ]]; then
    echo "FAIL: missing required executable $lib/awdl-up (install brcmfmac-awdl-dkms)"
    exit 1
fi
if run_redacted "$lib/awdl-up"; then
    echo "PASS: awdl-up"
else
    echo "FAIL: awdl-up exited $?"
    fail=1
fi

if run_redacted "$lib/awdl-up" --status; then
    echo "PASS: awdl-up --status"
else
    echo "FAIL: awdl-up --status exited $?"
    fail=1
fi

if [[ -r $schedule_file ]]; then
    sched=$(cat "$schedule_file")
    echo "schedule: $sched"
    if [[ ! $sched =~ ^[0-9]+[[:space:]]+[0-9]+[[:space:]]+[A-Za-z0-9_-]+$ ]]; then
        echo "FAIL: invalid or incomplete schedule in $schedule_file: '$sched'"
        fail=1
    fi
else
    echo "FAIL: $schedule_file missing after awdl-up"
    fail=1
fi

if run_redacted "$ip_bin" -d link show awdl0 > "$out/awdl0-link.txt"; then
    cat "$out/awdl0-link.txt"
else
    cat "$out/awdl0-link.txt"
    fail=1
fi

if run_redacted "$lib/awdl-up" --rebuild-stale; then
    echo "PASS: awdl-up --rebuild-stale"
else
    echo "FAIL: awdl-up --rebuild-stale exited $?"
    fail=1
fi

# 4. Active window smoke (default on for Mac Lab; verifies TX gate + clean teardown).
check_visible() {
    local expected=$1 status_json
    status_json=$("$lib/omdrop-discoverable" status --json 2>/dev/null) || return 1
    echo "status: $status_json"
    python3 - "$expected" "$status_json" <<'PY'
import json, sys
want = sys.argv[1] == "true"
d = json.loads(sys.argv[2])
got = d.get("visible")
if got is not want:
    print(f"FAIL: expected visible={want}, got {got!r}", file=sys.stderr)
    sys.exit(1)
PY
}

dump_discoverable_log() {
    if [[ -r $discoverable_log ]]; then
        tail -n 100 "$discoverable_log" 2>/dev/null | redact > "$out/discoverable.log" || true
    fi
}

if [[ $test_window == 1 ]]; then
    if [[ ! -x $lib/omdrop-discoverable ]]; then
        echo "FAIL: AWDL_TEST_WINDOW=1 requested but missing $lib/omdrop-discoverable"
        exit 1
    fi
    pre_status=$("$lib/omdrop-discoverable" status --json 2>/dev/null || true)
    if [[ -n $pre_status ]] && python3 -c 'import json,sys; sys.exit(0 if json.loads(sys.argv[1]).get("visible") is True else 1)' "$pre_status" 2>/dev/null; then
        echo "FAIL: pre-existing live AWDL window detected; refusing to interfere"
        exit 1
    fi
    run_redacted "$lib/omdrop-discoverable" start 20
    start_rc=$?
    if [[ $start_rc -eq 0 ]]; then
        window_started=1
        window_ok=1
        if ! check_visible true; then
            dump_discoverable_log
            window_ok=0
            fail=1
        fi
        if run_redacted "$lib/omdrop-discoverable" stop; then
            window_started=0
            if check_visible false; then
                if [[ $window_ok -eq 1 ]]; then
                    echo "PASS: omdrop-discoverable start/stop"
                fi
            else
                dump_discoverable_log
                fail=1
            fi
        else
            echo "FAIL: omdrop-discoverable stop exited $?"
            dump_discoverable_log
            fail=1
        fi
    elif [[ $start_rc -eq 5 ]]; then
        echo "FAIL: omdrop-discoverable start exited 5 (window already active); leaving it alone"
        dump_discoverable_log
        fail=1
    else
        window_started=1
        echo "FAIL: omdrop-discoverable start exited $start_rc"
        dump_discoverable_log
        fail=1
    fi
fi

exit "$fail"
