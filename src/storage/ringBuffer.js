import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Fixed-capacity circular ring buffer with O(1) push and chronological read.
 */
export class RingBuffer {
  constructor(capacity) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new Error(`RingBuffer capacity must be a positive integer, got ${capacity}`);
    }
    this.capacity = capacity;
    this.buffer = new Array(capacity);
    this.head = 0;
    this.size = 0;
  }

  push(item) {
    this.buffer[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) {
      this.size += 1;
    }
  }

  toArray() {
    if (this.size === 0) return [];
    const out = new Array(this.size);
    const start = (this.head - this.size + this.capacity) % this.capacity;
    for (let i = 0; i < this.size; i += 1) {
      out[i] = this.buffer[(start + i) % this.capacity];
    }
    return out;
  }

  latest() {
    if (this.size === 0) return null;
    const idx = (this.head - 1 + this.capacity) % this.capacity;
    return this.buffer[idx];
  }

  loadFromArray(items) {
    this.head = 0;
    this.size = 0;
    for (const item of items) {
      this.push(item);
    }
  }
}

/**
 * Multi-tier ring-buffer time-series store (inspired by c0m4r/kula):
 *  - Tier 1 (`1s`): 300 raw 1-second samples (5 minutes)
 *  - Tier 2 (`1m`): 120 1-minute aggregated rollups (2 hours)
 *  - Tier 3 (`5m`): 288 5-minute aggregated rollups (24 hours)
 */
export class TieredStore {
  constructor(options = {}) {
    this.tier1s = new RingBuffer(options.cap1s ?? 300);
    this.tier1m = new RingBuffer(options.cap1m ?? 120);
    this.tier5m = new RingBuffer(options.cap5m ?? 288);

    this.bucket1m = [];
    this.bucket5m = [];
    this.dataDir = options.dataDir || null;
  }

  record(sample) {
    const compact = compactSample(sample);
    this.tier1s.push(compact);

    this.bucket1m.push(compact);
    if (this.bucket1m.length >= 60) {
      const rollup1m = aggregateSamples(this.bucket1m);
      this.tier1m.push(rollup1m);
      this.bucket1m = [];

      this.bucket5m.push(rollup1m);
      if (this.bucket5m.length >= 5) {
        this.tier5m.push(aggregateSamples(this.bucket5m));
        this.bucket5m = [];
      }
    }
  }

  getHistory(tier = '1s') {
    switch (tier) {
      case '1m':
        return this.tier1m.toArray();
      case '5m':
        return this.tier5m.toArray();
      case '1s':
      default:
        return this.tier1s.toArray();
    }
  }

  getStats() {
    return {
      '1s': { count: this.tier1s.size, capacity: this.tier1s.capacity },
      '1m': { count: this.tier1m.size, capacity: this.tier1m.capacity },
      '5m': { count: this.tier5m.size, capacity: this.tier5m.capacity },
    };
  }

  async save() {
    if (!this.dataDir) return;
    await fs.mkdir(this.dataDir, { recursive: true });
    const filePath = path.join(this.dataDir, 'ring-store.json');
    const tmpPath = `${filePath}.tmp`;
    const payload = JSON.stringify({
      savedAt: Date.now(),
      tier1s: this.tier1s.toArray(),
      tier1m: this.tier1m.toArray(),
      tier5m: this.tier5m.toArray(),
    });
    await fs.writeFile(tmpPath, payload, 'utf8');
    await fs.rename(tmpPath, filePath);
  }

  async load() {
    if (!this.dataDir) return false;
    const filePath = path.join(this.dataDir, 'ring-store.json');
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.tier1s)) this.tier1s.loadFromArray(parsed.tier1s);
      if (Array.isArray(parsed.tier1m)) this.tier1m.loadFromArray(parsed.tier1m);
      if (Array.isArray(parsed.tier5m)) this.tier5m.loadFromArray(parsed.tier5m);
      return true;
    } catch {
      return false;
    }
  }
}

function compactSample(s) {
  return {
    ts: s.timestamp,
    cpu: s.cpu.total,
    cpuUser: s.cpu.user,
    cpuSys: s.cpu.system,
    cpuIoWait: s.cpu.iowait,
    memPct: s.mem.usedPercent,
    swapPct: s.mem.swapPercent,
    load1: s.load.load1,
    diskReadMBs: s.disk.readMBs,
    diskWriteMBs: s.disk.writeMBs,
    diskIops: s.disk.iops,
    netRxMbps: s.net.rxMbps,
    netTxMbps: s.net.txMbps,
    maxTempC: s.maxTempC,
  };
}

export function aggregateSamples(samples) {
  const n = samples.length;
  if (n === 0) return null;
  const avg = (key) => {
    let sum = 0;
    let count = 0;
    for (const s of samples) {
      if (typeof s[key] === 'number') {
        sum += s[key];
        count += 1;
      }
    }
    return count > 0 ? Math.round((sum / count) * 100) / 100 : null;
  };

  return {
    ts: samples[n - 1].ts,
    cpu: avg('cpu'),
    cpuUser: avg('cpuUser'),
    cpuSys: avg('cpuSys'),
    cpuIoWait: avg('cpuIoWait'),
    memPct: avg('memPct'),
    swapPct: avg('swapPct'),
    load1: avg('load1'),
    diskReadMBs: avg('diskReadMBs'),
    diskWriteMBs: avg('diskWriteMBs'),
    diskIops: Math.round(avg('diskIops') ?? 0),
    netRxMbps: avg('netRxMbps'),
    netTxMbps: avg('netTxMbps'),
    maxTempC: avg('maxTempC'),
  };
}

