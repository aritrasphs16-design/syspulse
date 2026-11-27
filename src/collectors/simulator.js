import os from 'node:os';

/**
 * Stateful cross-platform /proc & /sys simulator for Windows/macOS development
 * and `--sim` demo mode. Produces monotonic kernel-style counters that feed
 * into the exact same delta-computation pipeline as real Linux procfs.
 */
export class ProcSimulator {
  constructor() {
    this.tick = 0;
    this.prevOsCpus = os.cpus();
    this.simCounters = {
      sectorsRead: 1_240_000,
      sectorsWritten: 840_000,
      readsCompleted: 42_000,
      writesCompleted: 28_000,
      ioTimeMs: 120_000,
      rxBytes: 185_000_000,
      txBytes: 92_000_000,
      rxPackets: 240_000,
      txPackets: 180_000,
      ctxt: 9_500_000,
      intr: 4_200_000,
      procTicks: new Map([
        [1, 140],
        [412, 820],
        [890, 2410],
        [1024, 1520],
        [1337, 3200],
        [1842, 640],
        [2048, 490],
        [2410, 310],
      ]),
    };
  }

  sample() {
    this.tick += 1;
    const t = this.tick;
    const wave = Math.sin(t / 6) * 0.5 + 0.5; // smooth 0..1 wave
    const burst = t % 17 === 0 ? 1.8 : 1.0;

    // CPU from real os.cpus() on host, or synthetic if unavailable
    const cpus = os.cpus();
    const cores = cpus.map((c, idx) => {
      const times = c.times;
      const idle = times.idle;
      const active = times.user + times.sys + times.nice + times.irq;
      return {
        id: idx,
        user: Math.round(times.user / 10),
        nice: Math.round(times.nice / 10),
        system: Math.round(times.sys / 10),
        idle: Math.round(idle / 10),
        iowait: Math.round((t * (12 + wave * 18)) / 10),
        irq: Math.round(times.irq / 10),
        softirq: Math.round(t * 2),
        steal: 0,
        active: Math.round(active / 10),
        total: Math.round((active + idle) / 10),
      };
    });

    const agg = cores.reduce(
      (acc, c) => {
        acc.user += c.user;
        acc.nice += c.nice;
        acc.system += c.system;
        acc.idle += c.idle;
        acc.iowait += c.iowait;
        acc.irq += c.irq;
        acc.softirq += c.softirq;
        acc.steal += c.steal;
        acc.active += c.active;
        acc.total += c.total;
        return acc;
      },
      { user: 0, nice: 0, system: 0, idle: 0, iowait: 0, irq: 0, softirq: 0, steal: 0, active: 0, total: 0 }
    );

    const totalMem = os.totalmem() || 16 * 1024 ** 3;
    const freeMem = os.freemem() || Math.round(totalMem * (0.35 + wave * 0.1));
    const cached = Math.round(totalMem * 0.18);
    const buffers = Math.round(totalMem * 0.04);
    const available = Math.min(totalMem, freeMem + Math.round(cached * 0.6));
    const used = Math.max(0, totalMem - available);
    const swapTotal = 4 * 1024 ** 3;
    const swapUsed = Math.round(swapTotal * (0.06 + wave * 0.04));

    // Monotonic disk & network counters
    this.simCounters.sectorsRead += Math.round((180 + wave * 900) * burst);
    this.simCounters.sectorsWritten += Math.round((120 + wave * 650) * burst);
    this.simCounters.readsCompleted += Math.round(14 + wave * 45);
    this.simCounters.writesCompleted += Math.round(9 + wave * 32);
    this.simCounters.ioTimeMs += Math.round(12 + wave * 55);

    this.simCounters.rxBytes += Math.round((95_000 + wave * 1_450_000) * burst);
    this.simCounters.txBytes += Math.round((42_000 + wave * 620_000) * burst);
    this.simCounters.rxPackets += Math.round(120 + wave * 1100);
    this.simCounters.txPackets += Math.round(80 + wave * 700);
    this.simCounters.ctxt += Math.round(4200 + wave * 8500);
    this.simCounters.intr += Math.round(1900 + wave * 3400);

    const loadBase = Math.max(0.15, (os.loadavg()[0] || 0) || (0.45 + wave * 1.4));

    const processes = [
      { pid: 1, name: 'systemd', command: '/sbin/init --splash', state: 'S', rssBytes: 18 * 1024 ** 2, threads: 1 },
      { pid: 412, name: 'postgres', command: 'postgres: writer process', state: 'S', rssBytes: Math.round((410 + wave * 45) * 1024 ** 2), threads: 6 },
      { pid: 890, name: 'node', command: 'node src/cli.js serve', state: 'R', rssBytes: Math.round(process.memoryUsage().rss), threads: 7 },
      { pid: 1024, name: 'nginx', command: 'nginx: worker process', state: 'S', rssBytes: 94 * 1024 ** 2, threads: 4 },
      { pid: 1337, name: 'dockerd', command: '/usr/bin/dockerd -H fd://', state: 'S', rssBytes: Math.round((285 + wave * 20) * 1024 ** 2), threads: 14 },
      { pid: 1842, name: 'redis-server', command: 'redis-server 127.0.0.1:6379', state: 'S', rssBytes: 128 * 1024 ** 2, threads: 5 },
      { pid: 2048, name: 'sshd', command: 'sshd: admin@pts/0', state: 'S', rssBytes: 12 * 1024 ** 2, threads: 1 },
      { pid: 2410, name: 'journald', command: '/lib/systemd/systemd-journald', state: 'S', rssBytes: 64 * 1024 ** 2, threads: 1 },
    ].map((p) => {
      const prev = this.simCounters.procTicks.get(p.pid) || 100;
      const inc = Math.round((p.state === 'R' ? 18 : 4) + wave * 10);
      const next = prev + inc;
      this.simCounters.procTicks.set(p.pid, next);
      return { ...p, cpuTicks: next };
    });

    return {
      source: 'host-os+proc-sim',
      stat: {
        cpu: agg,
        cores,
        ctxt: this.simCounters.ctxt,
        intr: this.simCounters.intr,
        btime: Math.floor(Date.now() / 1000 - os.uptime()),
      },
      mem: {
        total: totalMem,
        free: freeMem,
        available,
        used,
        buffers,
        cached,
        swapTotal,
        swapFree: swapTotal - swapUsed,
        swapUsed,
      },
      load: {
        load1: Number(loadBase.toFixed(2)),
        load5: Number((loadBase * 0.92).toFixed(2)),
        load15: Number((loadBase * 0.85).toFixed(2)),
        runningProcs: 2 + Math.round(wave * 2),
        totalProcs: 164,
      },
      disks: [
        {
          name: 'nvme0n1',
          readsCompleted: this.simCounters.readsCompleted,
          sectorsRead: this.simCounters.sectorsRead,
          writesCompleted: this.simCounters.writesCompleted,
          sectorsWritten: this.simCounters.sectorsWritten,
          ioTimeMs: this.simCounters.ioTimeMs,
        },
      ],
      net: [
        {
          name: 'eth0',
          isLoopback: false,
          rxBytes: this.simCounters.rxBytes,
          rxPackets: this.simCounters.rxPackets,
          rxErrors: 0,
          txBytes: this.simCounters.txBytes,
          txPackets: this.simCounters.txPackets,
          txErrors: 0,
        },
      ],
      thermals: [
        { zone: 'thermal_zone0', type: 'x86_pkg_temp', celsius: Number((46 + wave * 14 * burst).toFixed(1)) },
        { zone: 'thermal_zone1', type: 'nvme_composite', celsius: Number((39 + wave * 8).toFixed(1)) },
      ],
      processes,
    };
  }
}

