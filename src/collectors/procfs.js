import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Parses `/proc/stat` into aggregate CPU counters, per-core counters,
 * context switches (`ctxt`), and total interrupts (`intr`).
 */
export function parseProcStat(content) {
  const lines = content.trim().split(/\r?\n/);
  let cpu = null;
  const cores = [];
  let ctxt = 0;
  let intr = 0;
  let btime = 0;

  for (const line of lines) {
    if (!line) continue;
    const parts = line.trim().split(/\s+/);
    const key = parts[0];

    if (key === 'cpu') {
      cpu = parseCpuFields(parts.slice(1));
    } else if (/^cpu\d+$/.test(key)) {
      cores.push({
        id: Number(key.slice(3)),
        ...parseCpuFields(parts.slice(1)),
      });
    } else if (key === 'ctxt') {
      ctxt = Number(parts[1]) || 0;
    } else if (key === 'intr') {
      intr = Number(parts[1]) || 0;
    } else if (key === 'btime') {
      btime = Number(parts[1]) || 0;
    }
  }

  return { cpu, cores, ctxt, intr, btime };
}

function parseCpuFields(fields) {
  const nums = fields.map((v) => Number(v) || 0);
  const [
    user = 0,
    nice = 0,
    system = 0,
    idle = 0,
    iowait = 0,
    irq = 0,
    softirq = 0,
    steal = 0,
  ] = nums;
  const idleAll = idle + iowait;
  const active = user + nice + system + irq + softirq + steal;
  const total = idleAll + active;
  return { user, nice, system, idle, iowait, irq, softirq, steal, active, total };
}

/**
 * Parses `/proc/meminfo` into byte-denominated memory statistics.
 */
export function parseProcMeminfo(content) {
  const map = new Map();
  for (const line of content.split(/\r?\n/)) {
    const match = /^([^:]+):\s+(\d+)\s*(kB)?/i.exec(line.trim());
    if (!match) continue;
    const key = match[1];
    const value = Number(match[2]) || 0;
    const multiplier = match[3] ? 1024 : 1;
    map.set(key, value * multiplier);
  }

  const total = map.get('MemTotal') ?? 0;
  const free = map.get('MemFree') ?? 0;
  const available = map.get('MemAvailable') ?? free;
  const buffers = map.get('Buffers') ?? 0;
  const cached = (map.get('Cached') ?? 0) + (map.get('SReclaimable') ?? 0);
  const swapTotal = map.get('SwapTotal') ?? 0;
  const swapFree = map.get('SwapFree') ?? 0;
  const used = Math.max(0, total - available);
  const swapUsed = Math.max(0, swapTotal - swapFree);

  return {
    total,
    free,
    available,
    used,
    buffers,
    cached,
    swapTotal,
    swapFree,
    swapUsed,
  };
}

/**
 * Parses `/proc/loadavg` into 1m, 5m, 15m load averages and process counts.
 */
export function parseProcLoadavg(content) {
  const parts = content.trim().split(/\s+/);
  const [runStr = '0/0'] = [parts[3]];
  const [running = 0, total = 0] = runStr.split('/').map((n) => Number(n) || 0);
  return {
    load1: Number(parts[0]) || 0,
    load5: Number(parts[1]) || 0,
    load15: Number(parts[2]) || 0,
    runningProcs: running,
    totalProcs: total,
  };
}

const BLOCK_DEVICE_RE = /^(sd[a-z]+|nvme\d+n\d+|vd[a-z]+|hd[a-z]+|xvd[a-z]+|mmcblk\d+)$/;

/**
 * Parses `/proc/diskstats` for physical/virtual block devices (excluding partitions/loop).
 */
export function parseProcDiskstats(content) {
  const devices = [];
  for (const line of content.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 14) continue;
    const name = parts[2];
    if (!BLOCK_DEVICE_RE.test(name)) continue;

    devices.push({
      name,
      readsCompleted: Number(parts[3]) || 0,
      sectorsRead: Number(parts[5]) || 0,
      writesCompleted: Number(parts[7]) || 0,
      sectorsWritten: Number(parts[9]) || 0,
      ioTimeMs: Number(parts[12]) || 0,
    });
  }
  return devices;
}

/**
 * Parses `/proc/net/dev` into per-interface RX/TX byte and packet counters.
 */
export function parseProcNetDev(content) {
  const interfaces = [];
  const lines = content.split(/\r?\n/).slice(2); // skip 2 header lines
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes(':')) continue;
    const [ifaceRaw, rest] = trimmed.split(':');
    const name = ifaceRaw.trim();
    const cols = rest.trim().split(/\s+/).map((v) => Number(v) || 0);
    if (cols.length < 16) continue;

    interfaces.push({
      name,
      isLoopback: name === 'lo',
      rxBytes: cols[0],
      rxPackets: cols[1],
      rxErrors: cols[2],
      txBytes: cols[8],
      txPackets: cols[9],
      txErrors: cols[10],
    });
  }
  return interfaces;
}

/**
 * Parses `/proc/<pid>/stat` (and optional cmdline) for process CPU ticks and RSS.
 */
export function parseProcessStat(statContent, cmdline = '', pageSize = 4096) {
  const openParen = statContent.indexOf('(');
  const closeParen = statContent.lastIndexOf(')');
  if (openParen === -1 || closeParen === -1) return null;

  const pid = Number(statContent.slice(0, openParen).trim());
  const comm = statContent.slice(openParen + 1, closeParen);
  const rest = statContent.slice(closeParen + 2).trim().split(/\s+/);
  // In /proc/[pid]/stat, fields after comm start at index 0 = state (field 3)
  const state = rest[0] || '?';
  const utime = Number(rest[11]) || 0;
  const stime = Number(rest[12]) || 0;
  const threads = Number(rest[17]) || 1;
  const rssPages = Number(rest[21]) || 0;

  return {
    pid,
    name: comm,
    command: cmdline ? cmdline.replace(/\0+/g, ' ').trim() : comm,
    state,
    cpuTicks: utime + stime,
    rssBytes: rssPages * pageSize,
    threads,
  };
}

/**
 * Reads thermal zones from `/sys/class/thermal/thermal_zone*`.
 */
export async function readThermalZones(sysRoot = '/sys') {
  const thermalDir = path.join(sysRoot, 'class', 'thermal');
  try {
    const entries = await fs.readdir(thermalDir);
    const zones = [];
    for (const entry of entries) {
      if (!entry.startsWith('thermal_zone')) continue;
      const zonePath = path.join(thermalDir, entry);
      try {
        const [typeRaw, tempRaw] = await Promise.all([
          fs.readFile(path.join(zonePath, 'type'), 'utf8').catch(() => entry),
          fs.readFile(path.join(zonePath, 'temp'), 'utf8'),
        ]);
        const milliC = Number(tempRaw.trim());
        if (Number.isFinite(milliC) && milliC > 0) {
          zones.push({
            zone: entry,
            type: typeRaw.trim(),
            celsius: Number((milliC / 1000).toFixed(1)),
          });
        }
      } catch {
        // Ignore unreadable thermal zone
      }
    }
    return zones;
  } catch {
    return [];
  }
}

/**
 * Reads top processes from `/proc/<pid>/stat` and `/proc/<pid>/cmdline`.
 */
export async function readProcProcesses(procRoot = '/proc', limit = 15) {
  try {
    const entries = await fs.readdir(procRoot);
    const pids = entries.filter((e) => /^\d+$/.test(e));
    const results = [];

    // Read in small batches to avoid EMFILE
    const batchSize = 64;
    for (let i = 0; i < pids.length; i += batchSize) {
      const batch = pids.slice(i, i + batchSize);
      const parsed = await Promise.all(
        batch.map(async (pid) => {
          try {
            const stat = await fs.readFile(path.join(procRoot, pid, 'stat'), 'utf8');
            const cmd = await fs
              .readFile(path.join(procRoot, pid, 'cmdline'), 'utf8')
              .catch(() => '');
            return parseProcessStat(stat, cmd);
          } catch {
            return null;
          }
        })
      );
      for (const item of parsed) {
        if (item) results.push(item);
      }
    }

    return results.sort((a, b) => b.rssBytes - a.rssBytes).slice(0, limit);
  } catch {
    return [];
  }
}

/**
 * Reads a full raw Linux `/proc` + `/sys` snapshot.
 */
export async function readLinuxSnapshot(procRoot = '/proc', sysRoot = '/sys') {
  const [statRaw, memRaw, loadRaw, diskRaw, netRaw, thermals, processes] = await Promise.all([
    fs.readFile(path.join(procRoot, 'stat'), 'utf8'),
    fs.readFile(path.join(procRoot, 'meminfo'), 'utf8'),
    fs.readFile(path.join(procRoot, 'loadavg'), 'utf8'),
    fs.readFile(path.join(procRoot, 'diskstats'), 'utf8').catch(() => ''),
    fs.readFile(path.join(procRoot, 'net', 'dev'), 'utf8').catch(() => ''),
    readThermalZones(sysRoot),
    readProcProcesses(procRoot, 20),
  ]);

  return {
    source: 'linux-procfs',
    stat: parseProcStat(statRaw),
    mem: parseProcMeminfo(memRaw),
    load: parseProcLoadavg(loadRaw),
    disks: parseProcDiskstats(diskRaw),
    net: parseProcNetDev(netRaw),
    thermals,
    processes,
  };
}

