#!/usr/bin/env node
import fs from 'node:fs/promises';
import { SystemCollector } from './collectors/index.js';
import { collectHardwareInventory } from './collectors/hardware.js';
import { TieredStore } from './storage/ringBuffer.js';
import { DiagnosticsEngine } from './alerts/diagnostics.js';
import { createMonitorServer } from './server/http.js';
import { runTui } from './tui/dashboard.js';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i += 1;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function printHelp() {
  console.log(`SysPulse — Lightweight Linux System & Hardware Monitor

Usage:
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
  --help              Show this help message`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const command = args._[0] || 'serve';
  const port = Number(args.port || 8080);
  const host = String(args.host || '127.0.0.1');
  const intervalMs = Math.max(250, Number(args.interval || 1000));
  const sim = Boolean(args.sim);
  const dataDir = typeof args['data-dir'] === 'string' ? args['data-dir'] : null;

  const collector = new SystemCollector({ sim });
  const store = new TieredStore({ dataDir });
  const diagnostics = new DiagnosticsEngine();

  if (command === 'serve') {
    const app = createMonitorServer({ collector, store, diagnostics, intervalMs });
    const addr = await app.start(port, host);
    console.log(`[syspulse] Dashboard running at http://${addr.address}:${addr.port}`);
    console.log(`[syspulse] Prometheus metrics at http://${addr.address}:${addr.port}/metrics`);
    console.log(`[syspulse] Collector mode: ${collector.getHostInfo().source}`);

    const shutdown = async () => {
      console.log('\n[syspulse] Shutting down...');
      await app.stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  if (command === 'tui') {
    await runTui({ collector, store, diagnostics, intervalMs });
    return;
  }

  if (command === 'snapshot' || command === 'doctor' || command === 'bundle') {
    await collector.collect();
    await new Promise((r) => setTimeout(r, 200));
    const sample = await collector.collect();
    const hostInfo = collector.getHostInfo();
    const report = diagnostics.evaluate(sample, hostInfo.cpuCores);
    if (command === 'bundle') {
      await store.load();
      store.record(sample);
      const hardware = await collectHardwareInventory({
        useSimulator: collector.useSimulator,
        procRoot: collector.procRoot,
        sysRoot: collector.sysRoot,
      });
      const bundle = JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          host: hostInfo,
          hardware,
          snapshot: sample,
          alerts: report,
          history: {
            '1s': store.getHistory('1s'),
            '1m': store.getHistory('1m'),
            '5m': store.getHistory('5m'),
          },
        },
        null,
        2
      );
      if (typeof args.out === 'string') {
        await fs.writeFile(args.out, bundle, 'utf8');
        console.log(`[syspulse] Diagnostic bundle written to ${args.out}`);
      } else {
        console.log(bundle);
      }
      return;
    }
    if (command === 'snapshot') {
      console.log(JSON.stringify({ host: hostInfo, sample, alerts: report }, null, 2));
    } else {
      console.log(`SysPulse Doctor — ${hostInfo.hostname} (${hostInfo.source})`);
      console.log(`Status: ${report.status.toUpperCase()}`);
      console.log(`CPU: ${sample.cpu.total}% | Memory: ${sample.mem.usedPercent}% | Load1: ${sample.load.load1}`);
      if (report.active.length === 0) {
        console.log('No hardware or OS anomalies detected.');
      } else {
        for (const a of report.active) {
          console.log(`- [${a.severity.toUpperCase()}] ${a.message} -> ${a.hint}`);
        }
      }
    }
    return;
  }

  console.error(`Unknown command: ${command}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error('[syspulse] Fatal error:', err);
  process.exit(1);
});

