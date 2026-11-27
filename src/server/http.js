import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatPrometheusMetrics } from '../exporters/prometheus.js';
import { collectHardwareInventory } from '../collectors/hardware.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_HTML_PATH = path.join(__dirname, 'public', 'index.html');

export function createMonitorServer({ collector, store, diagnostics, intervalMs = 1000 }) {
  const sseClients = new Set();
  let latestSample = null;
  let latestAlerts = { status: 'healthy', active: [], recent: [] };
  let cachedHardware = null;
  let timer = null;
  let saveCounter = 0;

  const hostInfo = collector.getHostInfo();

  async function getHardware() {
    if (!cachedHardware) {
      cachedHardware = await collectHardwareInventory({
        useSimulator: collector.useSimulator,
        procRoot: collector.procRoot,
        sysRoot: collector.sysRoot,
      });
    }
    return cachedHardware;
  }

  async function tick() {
    try {
      const sample = await collector.collect();
      latestSample = sample;
      store.record(sample);
      latestAlerts = diagnostics.evaluate(sample, hostInfo.cpuCores);

      saveCounter += 1;
      if (saveCounter % 30 === 0) {
        store.save().catch(() => {});
      }

      if (sseClients.size > 0) {
        const payload = JSON.stringify({
          sample,
          alerts: latestAlerts,
          tiers: store.getStats(),
        });
        const frame = `event: metrics\ndata: ${payload}\n\n`;
        for (const res of sseClients) {
          if (!res.writableEnded) {
            res.write(frame);
          } else {
            sseClients.delete(res);
          }
        }
      }
    } catch (err) {
      // Keep server alive on transient /proc read errors
      console.error('[syspulse] collection error:', err.message);
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (req.method === 'GET' && pathname === '/') {
      try {
        const html = await fs.readFile(PUBLIC_HTML_PATH, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
      } catch {
        sendJson(res, 500, { error: 'Dashboard UI not found' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/healthz') {
      sendJson(res, 200, { ok: true, status: latestAlerts.status, uptimeSec: hostInfo.uptimeSec });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/snapshot') {
      if (!latestSample) {
        await tick();
      }
      sendJson(res, 200, {
        host: hostInfo,
        sample: latestSample,
        alerts: latestAlerts,
        tiers: store.getStats(),
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/history') {
      const tier = url.searchParams.get('tier') || '1s';
      if (!['1s', '1m', '5m'].includes(tier)) {
        sendJson(res, 400, { error: 'Invalid tier. Use 1s, 1m, or 5m.' });
        return;
      }
      sendJson(res, 200, {
        tier,
        stats: store.getStats()[tier],
        points: store.getHistory(tier),
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/processes') {
      sendJson(res, 200, {
        timestamp: latestSample?.timestamp || Date.now(),
        processes: latestSample?.processes || [],
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/alerts') {
      sendJson(res, 200, latestAlerts);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/hardware') {
      const hardware = await getHardware();
      sendJson(res, 200, hardware);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/bundle') {
      if (!latestSample) {
        await tick();
      }
      const hardware = await getHardware();
      const bundle = {
        generatedAt: new Date().toISOString(),
        host: hostInfo,
        hardware,
        snapshot: latestSample,
        alerts: latestAlerts,
        history: {
          '1s': store.getHistory('1s'),
          '1m': store.getHistory('1m'),
          '5m': store.getHistory('5m'),
        },
      };
      const filename = `syspulse-bundle-${hostInfo.hostname}-${Date.now()}.json`;
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(bundle, null, 2));
      return;
    }

    if (req.method === 'GET' && pathname === '/metrics') {
      const body = formatPrometheusMetrics(latestSample, hostInfo);
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
      res.end(body);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: hello\ndata: ${JSON.stringify({ host: hostInfo })}\n\n`);
      if (latestSample) {
        res.write(
          `event: metrics\ndata: ${JSON.stringify({
            sample: latestSample,
            alerts: latestAlerts,
            tiers: store.getStats(),
          })}\n\n`
        );
      }
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  async function start(port = 8080, host = '127.0.0.1') {
    await store.load();
    await tick(); // prime initial baseline
    await tick(); // compute first delta
    timer = setInterval(tick, intervalMs);
    timer.unref();

    return new Promise((resolve) => {
      server.listen(port, host, () => {
        resolve(server.address());
      });
    });
  }

  async function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    for (const res of sseClients) {
      res.end();
    }
    sseClients.clear();
    await store.save().catch(() => {});
    return new Promise((resolve) => server.close(resolve));
  }

  return { server, start, stop, tick };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

