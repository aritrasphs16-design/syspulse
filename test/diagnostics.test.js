import test from 'node:test';
import assert from 'node:assert/strict';
import { DiagnosticsEngine } from '../src/alerts/diagnostics.js';
import { formatPrometheusMetrics } from '../src/exporters/prometheus.js';

test('DiagnosticsEngine flags critical CPU and thermal alerts', () => {
  const engine = new DiagnosticsEngine();
  const sample = {
    timestamp: Date.now(),
    cpu: { total: 97, user: 80, system: 10, iowait: 7 },
    mem: { usedPercent: 60, swapPercent: 10 },
    load: { load1: 2.0 },
    maxTempC: 88,
  };
  const res = engine.evaluate(sample, 4);
  assert.equal(res.status, 'critical');
  assert.ok(res.active.some((a) => a.component === 'cpu' && a.severity === 'critical'));
  assert.ok(res.active.some((a) => a.component === 'thermal' && a.severity === 'critical'));
});

test('formatPrometheusMetrics outputs valid Prometheus gauges', () => {
  const sample = {
    cpu: { total: 42.5, user: 30, system: 10, iowait: 2.5 },
    mem: { total: 1000, used: 400, available: 600, cached: 200, swapUsed: 0 },
    load: { load1: 1.1, load5: 0.9, load15: 0.8 },
    disk: { readMBs: 12.5, writeMBs: 4.2 },
    net: { rxMbps: 8.4, txMbps: 2.1 },
    maxTempC: 51.2,
  };
  const text = formatPrometheusMetrics(sample, { hostname: 'linux-node-01' });
  assert.match(text, /syspulse_cpu_usage_percent\{host="linux-node-01",mode="total"\} 42\.5/);
  assert.match(text, /syspulse_thermal_celsius\{host="linux-node-01"\} 51\.2/);
});

