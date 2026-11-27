# SysPulse — Zero-Dependency Linux System & Hardware Monitor

[![CI](https://github.com/aritrasphs16-design/syspulse/actions/workflows/ci.yml/badge.svg)](https://github.com/aritrasphs16-design/syspulse/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-22%2B%20%7C%2024-339933?logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![License](https://img.shields.io/badge/license-MIT-blue)

**SysPulse** is a lightweight, self-contained Linux server & hardware observability tool inspired by [`c0m4r/kula`](https://github.com/c0m4r/kula). Engineered with **zero external runtime dependencies** (`0` npm packages, `0` external databases, `0` frontend CDNs), it reads kernel telemetry directly from `/proc` and `/sys`, stores multi-resolution history in a bounded **tiered ring-buffer**, and exposes a real-time **Web Dashboard**, **Terminal UI (TUI)**, **Prometheus `/metrics`**, and **automated root-cause diagnostics**.

---

## Why SysPulse? (Engineering Highlights)

- **Zero-Dependency & Air-Gapped Ready**: Built purely on the Node.js standard library (`node:http`, `node:fs`, `node:os`, `node:test`). No supply-chain bloat, no external TSDB (Prometheus/InfluxDB) required, and no CDN assets.
- **Direct Linux Kernel Telemetry**: Parses `/proc/stat`, `/proc/meminfo`, `/proc/loadavg`, `/proc/diskstats`, `/proc/net/dev`, `/proc/<pid>/stat`, `/proc/cpuinfo`, `/sys/class/thermal/*`, `/sys/class/dmi/id/*`, and `/sys/block/*/queue/rotational` with pure, unit-tested parsers.
- **Cross-Platform Development Mode**: Automatically detects non-Linux hosts (Windows/macOS) or `--sim` to pair real host OS CPU/memory stats with a monotonic kernel-counter simulator—allowing full local development, testing, and live demos anywhere.
- **Bounded `O(1)` Tiered Ring-Buffer Engine**: Prevents unbounded memory/disk growth by automatically rolling up samples across 3 retention tiers (`1s` → `1m` → `5m`) with optional atomic disk persistence (`--data-dir`).
- **Automated Hardware/OS Diagnostics & Support Bundles**: Evaluates CPU saturation, `iowait` bottlenecks, memory/swap pressure, thermal thresholds, and load-per-core ratios to surface actionable troubleshooting hints (`doctor` CLI) and one-click JSON support bundles (`/api/bundle`).

---

## System Architecture

```mermaid
flowchart LR
    subgraph Sources["Telemetry Sources"]
        Linux["Linux Kernel (/proc & /sys)"]
        Sim["Host OS + Kernel Simulator (--sim)"]
    end

    subgraph Core["Core Engine (Zero-Dep Node.js)"]
        Collector["SystemCollector\n(Delta Rates & Hardware Inventory)"]
        Ring["TieredStore Ring-Buffer\n1s (5m) -> 1m (2h) -> 5m (24h)"]
        Diag["DiagnosticsEngine\n(Thresholds & Root-Cause Hints)"]
    end

    subgraph Outputs["Interfaces & Exporters"]
        Web["Web Dashboard\n(HTTP + SSE /api/stream)"]
        TUI["Terminal UI (ANSI + Sparklines)"]
        Prom["Prometheus (/metrics)"]
        Bundle["Support Bundle (JSON / CSV)"]
    end

    Linux --> Collector
    Sim --> Collector
    Collector --> Ring
    Collector --> Diag
    Ring --> Web
    Diag --> Web
    Ring --> TUI
    Collector --> Prom
    Ring --> Bundle
    Diag --> Bundle
```

---

## Features & Deep Dive

### 1. Kernel & Hardware Telemetry (`src/collectors/`)
| Subsystem | Linux Source | Metrics Extracted |
| :--- | :--- | :--- |
| **CPU & Scheduler** | `/proc/stat` | Aggregate & per-core utilization (`user`, `system`, `iowait`, `idle`), context switches/s, interrupts/s |
| **Memory & Swap** | `/proc/meminfo` | Total, Used, Available, Buffers, Cached (`SReclaimable`), Swap Used |
| **Load & Processes** | `/proc/loadavg`, `/proc/<pid>/stat` | 1m/5m/15m load averages, runnable/total threads, per-process RSS, state, and command line |
| **Block Storage** | `/proc/diskstats`, `/sys/block/*/queue/rotational` | Read/Write MB/s, IOPS, NVMe/SSD vs HDD media classification & capacity |
| **Network** | `/proc/net/dev`, `/sys/class/net/*` | Non-loopback RX/TX Mbps, packet errors, link operational state & speed |
| **Thermal & BIOS** | `/sys/class/thermal/thermal_zone*`, `/sys/class/dmi/id/*` | Package/NVMe temperatures (°C), system vendor, product name, BIOS version/date, CPU virtualization (`VT-x`/`AMD-V`) |

### 2. Tiered Ring-Buffer Storage (`src/storage/ringBuffer.js`)
Instead of appending unbounded arrays or requiring an external database:
- **Tier 1 (`1s`)**: 300 raw 1-second samples (5 minutes of high-resolution telemetry).
- **Tier 2 (`1m`)**: 120 1-minute aggregated rollups (2 hours).
- **Tier 3 (`5m`)**: 288 5-minute aggregated rollups (24 hours).
- **Atomic Persistence**: Uses write-to-temp + `fs.rename()` when `--data-dir` is enabled so history survives restarts without corruption.

### 3. Real-Time Web Dashboard (`src/server/public/index.html`)
- **Live SSE Streaming**: Pushes 1-second updates over `EventSource` (`/api/stream`) with a **Pause/Resume** toggle.
- **Interactive Canvas Charts**: Zero-library HTML5 Canvas line charts with **hover tooltips** (exact timestamp & values) and `1s` / `1m` / `5m` tier switching.
- **Process Search & Exports**: Filter running processes by PID/name/command, export chart history as **CSV**, or download a full **Diagnostic Support Bundle** (`/api/bundle`).

### 4. Terminal UI (`src/tui/dashboard.js`)
- Lightweight ANSI terminal interface with live Unicode sparklines (`▁▂▃▄▅▆▇█`), utilization bars, top processes, and alert status—ideal for SSH sessions.

---

## Quick Start

Requires **Node.js >= 22** (tested on Node 22 & 24). **No `npm install` needed.**

```bash
# Clone the repository
git clone https://github.com/aritrasphs16-design/syspulse.git
cd syspulse

# 1. Run the automated test suite
npm test

# 2. Start the Web Dashboard (http://127.0.0.1:8080)
npm start

# 3. Start the Terminal UI (press 'q' to exit)
npm run tui

# 4. Run CLI health diagnostics
npm run doctor

# 5. Generate a full hardware + diagnostics support bundle
npm run bundle -- --out support-bundle.json
```

---

## CLI Reference

```text
node src/cli.js <command> [options]

Commands:
  serve      Start HTTP dashboard, SSE stream, and /metrics endpoint (default)
  tui        Start interactive Terminal UI dashboard
  snapshot   Print a single JSON diagnostic snapshot and exit
  doctor     Run system health diagnostics and print a report
  bundle     Generate a full hardware + diagnostics support bundle

Options:
  --port <num>        HTTP port for serve (default: 8080)
  --host <addr>       Bind address for serve (default: 127.0.0.1)
  --interval <ms>     Polling interval in ms (default: 1000)
  --data-dir <path>   Persist tiered ring-buffer history to disk
  --out <file>        Output path for bundle command (default: stdout)
  --sim               Force cross-platform /proc & /sys simulator
  --help              Show help message
```

---

## API Endpoints

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/` | `GET` | Self-contained dark-mode Web Dashboard |
| `/api/snapshot` | `GET` | Latest system sample, host metadata, and active alerts |
| `/api/history?tier=1s\|1m\|5m` | `GET` | Historical time-series from the tiered ring buffer |
| `/api/processes` | `GET` | Top processes sorted by RSS memory |
| `/api/alerts` | `GET` | Active and recent diagnostic alerts with hints |
| `/api/hardware` | `GET` | Hardware, BIOS/DMI, storage media, and NIC link inventory |
| `/api/bundle` | `GET` | Downloadable JSON support bundle (hardware + alerts + history) |
| `/api/stream` | `GET` | Live Server-Sent Events (SSE) stream |
| `/metrics` | `GET` | Prometheus text exposition format (`0.0.4`) |
| `/healthz` | `GET` | Liveness/readiness probe |

---

## Deployment (Docker & `systemd`)

### Docker (Linux `/proc` & `/sys`)
```bash
docker build -t syspulse .
docker run --rm -p 8080:8080 --pid=host syspulse
```

### Linux `systemd` Service
A hardened unit file is included at [`deploy/syspulse.service`](deploy/syspulse.service) with `ReadOnlyPaths=/proc /sys` and automatic restarts:
```bash
sudo cp -r . /opt/syspulse
sudo cp deploy/syspulse.service /etc/systemd/system/
sudo systemctl enable --now syspulse
```

---

## Testing & CI

All parsers, ring-buffer rollups, diagnostics, Prometheus formatting, and HTTP/SSE endpoints are covered by `node:test` unit and integration tests in [`test/`](test/):
```bash
npm test
```
GitHub Actions CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the full test suite and CLI smoke checks across **Node.js 22 & 24** on every push and pull request.
