import fs from 'node:fs';
import os from 'node:os';
import { readLinuxSnapshot } from './procfs.js';
import { ProcSimulator } from './simulator.js';

/**
 * Unified system metrics collector.
 * Automatically uses `/proc` and `/sys` on Linux, or falls back to
 * `ProcSimulator` on non-Linux hosts / when `--sim` is enabled.
 */
export class SystemCollector {
  constructor(options = {}) {
    const hasLinuxProc = process.platform === 'linux' && fs.existsSync('/proc/stat');
    this.useSimulator = Boolean(options.sim || !hasLinuxProc);
    this.procRoot = options.procRoot || '/proc';
    this.sysRoot = options.sysRoot || '/sys';
    this.simulator = this.useSimulator ? new ProcSimulator() : null;
    this.prevRaw = null;
    this.prevTs = 0;
  }

  getHostInfo() {
    return {
      hostname: os.hostname(),
      platform: process.platform,
      arch: os.arch(),
      release: os.release(),
      cpuModel: os.cpus()[0]?.model || 'Unknown CPU',
      cpuCores: os.cpus().length || 1,
      totalMemBytes: os.totalmem(),
      uptimeSec: Math.floor(os.uptime()),
      source: this.useSimulator ? 'host-os+proc-sim' : 'linux-procfs',
    };
  }

  async collect() {
    const now = Date.now();
    const raw = this.useSimulator
      ? this.simulator.sample()
      : await readLinuxSnapshot(this.procRoot, this.sysRoot);

    const dtSec = this.prevTs > 0 ? Math.max(0.1, (now - this.prevTs) / 1000) : 1;
    const prev = this.prevRaw;

    const cpu = computeCpuPercentages(prev?.stat?.cpu, raw.stat?.cpu);
    const cores = (raw.stat?.cores || []).map((c) => {
      const prevCore = prev?.stat?.cores?.find((p) => p.id === c.id);
      return { id: c.id, ...computeCpuPercentages(prevCore, c) };
    });

    const disk = computeDiskRates(prev?.disks || [], raw.disks || [], dtSec);
    const net = computeNetRates(prev?.net || [], raw.net || [], dtSec);

    const mem = {
      ...raw.mem,
      usedPercent: raw.mem.total > 0 ? round1((raw.mem.used / raw.mem.total) * 100) : 0,
      swapPercent: raw.mem.swapTotal > 0 ? round1((raw.mem.swapUsed / raw.mem.swapTotal) * 100) : 0,
    };

    const ctxtPerSec = prev ? Math.max(0, Math.round((raw.stat.ctxt - prev.stat.ctxt) / dtSec)) : 0;
    const intrPerSec = prev ? Math.max(0, Math.round((raw.stat.intr - prev.stat.intr) / dtSec)) : 0;

    const maxTempC = raw.thermals.length
      ? Math.max(...raw.thermals.map((z) => z.celsius))
      : null;

    this.prevRaw = raw;
    this.prevTs = now;

    return {
      timestamp: now,
      source: raw.source,
      cpu,
      cores,
      mem,
      load: raw.load,
      disk,
      net,
      thermals: raw.thermals,
      maxTempC,
      ctxtPerSec,
      intrPerSec,
      processes: raw.processes,
      uptimeSec: Math.floor(os.uptime()),
    };
  }
}

function computeCpuPercentages(prev, curr) {
  if (!prev || !curr) {
    return { total: 0, user: 0, system: 0, iowait: 0 };
  }
  const dTotal = curr.total - prev.total;
  if (dTotal <= 0) {
    return { total: 0, user: 0, system: 0, iowait: 0 };
  }
  const dActive = curr.active - prev.active;
  const dUser = (curr.user + curr.nice) - (prev.user + prev.nice);
  const dSys = (curr.system + curr.irq + curr.softirq) - (prev.system + prev.irq + prev.softirq);
  const dIo = curr.iowait - prev.iowait;

  return {
    total: clampPercent((dActive / dTotal) * 100),
    user: clampPercent((dUser / dTotal) * 100),
    system: clampPercent((dSys / dTotal) * 100),
    iowait: clampPercent((dIo / dTotal) * 100),
  };
}

function computeDiskRates(prevDisks, currDisks, dtSec) {
  let readBytesPerSec = 0;
  let writeBytesPerSec = 0;
  let iops = 0;
  const devices = currDisks.map((d) => {
    const p = prevDisks.find((x) => x.name === d.name);
    if (!p) {
      return { name: d.name, readMBs: 0, writeMBs: 0, iops: 0 };
    }
    const rBytes = Math.max(0, d.sectorsRead - p.sectorsRead) * 512 / dtSec;
    const wBytes = Math.max(0, d.sectorsWritten - p.sectorsWritten) * 512 / dtSec;
    const devIops = Math.max(0, (d.readsCompleted - p.readsCompleted) + (d.writesCompleted - p.writesCompleted)) / dtSec;
    readBytesPerSec += rBytes;
    writeBytesPerSec += wBytes;
    iops += devIops;
    return {
      name: d.name,
      readMBs: round2(rBytes / (1024 * 1024)),
      writeMBs: round2(wBytes / (1024 * 1024)),
      iops: Math.round(devIops),
    };
  });

  return {
    readMBs: round2(readBytesPerSec / (1024 * 1024)),
    writeMBs: round2(writeBytesPerSec / (1024 * 1024)),
    iops: Math.round(iops),
    devices,
  };
}

function computeNetRates(prevNet, currNet, dtSec) {
  let rxBytesPerSec = 0;
  let txBytesPerSec = 0;
  const interfaces = currNet
    .filter((n) => !n.isLoopback)
    .map((n) => {
      const p = prevNet.find((x) => x.name === n.name);
      if (!p) {
        return { name: n.name, rxMbps: 0, txMbps: 0, errors: n.rxErrors + n.txErrors };
      }
      const rxB = Math.max(0, n.rxBytes - p.rxBytes) / dtSec;
      const txB = Math.max(0, n.txBytes - p.txBytes) / dtSec;
      rxBytesPerSec += rxB;
      txBytesPerSec += txB;
      return {
        name: n.name,
        rxMbps: round2((rxB * 8) / 1_000_000),
        txMbps: round2((txB * 8) / 1_000_000),
        errors: n.rxErrors + n.txErrors,
      };
    });

  return {
    rxMbps: round2((rxBytesPerSec * 8) / 1_000_000),
    txMbps: round2((txBytesPerSec * 8) / 1_000_000),
    interfaces,
  };
}

function clampPercent(v) {
  return round1(Math.max(0, Math.min(100, v)));
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

