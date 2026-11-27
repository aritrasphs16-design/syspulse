import test from 'node:test';
import assert from 'node:assert/strict';
import { SystemCollector } from '../src/collectors/index.js';
import { TieredStore } from '../src/storage/ringBuffer.js';
import { DiagnosticsEngine } from '../src/alerts/diagnostics.js';
import { createMonitorServer } from '../src/server/http.js';

test('HTTP server serves snapshot, history, processes, metrics, and healthz', async () => {
  const collector = new SystemCollector({ sim: true });
  const store = new TieredStore();
  const diagnostics = new DiagnosticsEngine();
  const app = createMonitorServer({ collector, store, diagnostics, intervalMs: 500 });

  const addr = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const health = await fetch(`${base}/healthz`).then((r) => r.json());
    assert.equal(health.ok, true);

    const snap = await fetch(`${base}/api/snapshot`).then((r) => r.json());
    assert.ok(snap.sample.cpu.total >= 0);
    assert.ok(snap.host.cpuCores >= 1);

    const hist = await fetch(`${base}/api/history?tier=1s`).then((r) => r.json());
    assert.equal(hist.tier, '1s');
    assert.ok(hist.points.length >= 1);

    const procs = await fetch(`${base}/api/processes`).then((r) => r.json());
    assert.ok(Array.isArray(procs.processes));
    assert.ok(procs.processes.length > 0);

    const metrics = await fetch(`${base}/metrics`).then((r) => r.text());
    assert.match(metrics, /syspulse_cpu_usage_percent/);

    const hw = await fetch(`${base}/api/hardware`).then((r) => r.json());
    assert.ok(hw.cpu?.model);
    assert.ok(Array.isArray(hw.storage));

    const bundleRes = await fetch(`${base}/api/bundle`);
    assert.match(bundleRes.headers.get('content-disposition') || '', /attachment; filename="syspulse-bundle-/);
    const bundle = await bundleRes.json();
    assert.ok(bundle.generatedAt);
    assert.ok(bundle.hardware);
    assert.ok(bundle.history['1s'].length >= 1);
  } finally {
    await app.stop();
  }
});

