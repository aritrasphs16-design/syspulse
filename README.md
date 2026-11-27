# SysPulse — Lightweight Linux System & Hardware Monitor

A zero-dependency, self-contained Linux server & hardware monitoring tool inspired by [c0m4r/kula](https://github.com/c0m4r/kula). Built to run in air-gapped or minimal environments with no external databases, no `node_modules`, and no CDN dependencies.

## Key Features

- **Direct Linux `/proc` & `/sys` Collectors** (`src/collectors/procfs.js`):
  - Parses `/proc/stat` (aggregate & per-core CPU, `iowait`, context switches, interrupts), `/proc/meminfo`, `/proc/loadavg`, `/proc/diskstats`, `/proc/net/dev`, `/proc/<pid>/stat`, and `/sys/class/thermal/thermal_zone*`.
  - **Cross-Platform Simulator Fallback** (`src/collectors/simulator.js`): Automatically uses host OS metrics + a realistic kernel counter simulator on Windows/macOS (or with `--sim`) so you can develop and demo anywhere.
- **Tiered Ring-Buffer Storage Engine** (`src/storage/ringBuffer.js`):
  - Fixed-capacity `O(1)` circular buffers with automatic rollups: **1s** (5m) → **1m** (2h) → **5m** (24h).
  - Bounded memory footprint and optional atomic disk persistence (`--data-dir`).
- **Real-Time Web Dashboard** (`src/server/http.js`, `src/server/public/index.html`):
  - Live **Server-Sent Events (SSE)** stream (`/api/stream`), HTML5 Canvas time-series charts, tier switcher (`1s` / `1m` / `5m`), per-core utilization bars, and top processes table.
- **Terminal UI (TUI)** (`src/tui/dashboard.js`):
  - Lightweight ANSI terminal dashboard with Unicode sparklines (`▁▂▃▄▅▆▇█`), progress bars, and process list for SSH sessions.
- **Diagnostics & Prometheus Exporter** (`src/alerts/diagnostics.js`, `src/exporters/prometheus.js`):
  - Automated threshold alerting with root-cause troubleshooting hints (`doctor` CLI & `/api/alerts`) plus a `/metrics` Prometheus endpoint.
- **Hardware & BIOS Inventory + Support Bundle** (`src/collectors/hardware.js`):
  - Parses `/proc/cpuinfo`, `/sys/class/dmi/id/*`, `/sys/block/*/queue/rotational` (NVMe/SSD vs HDD), and NIC link speeds, and exports full support bundles via `syspulse bundle` or `/api/bundle`.

## Quick Start

Requires **Node.js >= 22** (tested on Node v24.16.0). Zero `npm install` needed.

```bash
# 1. Run all unit & integration tests
npm test

# 2. Start the Web Dashboard (auto-detects Linux /proc or Windows/macOS simulator)
npm start
# Open http://127.0.0.1:8080

# 3. Start the Terminal UI (TUI)
npm run tui

# 4. Run a quick system health check
npm run doctor

# 5. Generate a full hardware + diagnostics support bundle
npm run bundle -- --out support-bundle.json
```

### CLI Options

```text
node src/cli.js <serve|tui|snapshot|doctor|bundle> [options]
  --port <num>        HTTP port (default: 8080)
  --host <addr>       Bind address (default: 127.0.0.1)
  --interval <ms>     Polling interval in ms (default: 1000)
  --data-dir <path>   Persist tiered ring-buffer history to disk
  --sim               Force cross-platform /proc & /sys simulator
```

### Docker (Linux `/proc` & `/sys`)

```bash
docker build -t syspulse .
docker run --rm -p 8080:8080 --pid=host syspulse
```

## API Endpoints

| Endpoint | Description |
| :--- | :--- |
| `GET /` | Self-contained dark-mode Web Dashboard |
| `GET /api/snapshot` | Latest system sample, host metadata, and active alerts |
| `GET /api/history?tier=1s\|1m\|5m` | Historical metrics from the tiered ring buffer |
| `GET /api/processes` | Top processes by RSS memory |
| `GET /api/alerts` | Active and recent diagnostic alerts |
| `GET /api/hardware` | Hardware, BIOS/DMI, storage media, and NIC link inventory |
| `GET /api/bundle` | Downloadable JSON support bundle (hardware + alerts + history) |
| `GET /api/stream` | Live Server-Sent Events (SSE) stream |
| `GET /metrics` | Prometheus text exposition format (`0.0.4`) |
| `GET /healthz` | Liveness/health probe |

