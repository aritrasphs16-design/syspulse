import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseProcStat,
  parseProcMeminfo,
  parseProcLoadavg,
  parseProcDiskstats,
  parseProcNetDev,
  parseProcessStat,
} from '../src/collectors/procfs.js';
import { parseCpuInfo } from '../src/collectors/hardware.js';

test('parseProcStat parses aggregate CPU, per-core, ctxt, and intr', () => {
  const sample = `
cpu  1000 50 300 8000 100 10 20 5 0 0
cpu0 500 25 150 4000 50 5 10 2 0 0
cpu1 500 25 150 4000 50 5 10 3 0 0
intr 456789 12 34
ctxt 987654
btime 1700000000
`;
  const parsed = parseProcStat(sample);
  assert.equal(parsed.cpu.user, 1000);
  assert.equal(parsed.cpu.system, 300);
  assert.equal(parsed.cpu.iowait, 100);
  assert.equal(parsed.cores.length, 2);
  assert.equal(parsed.cores[1].id, 1);
  assert.equal(parsed.ctxt, 987654);
  assert.equal(parsed.intr, 456789);
});

test('parseProcMeminfo converts kB fields to bytes and calculates used memory', () => {
  const sample = `
MemTotal:       16384000 kB
MemFree:         2048000 kB
MemAvailable:    8192000 kB
Buffers:          512000 kB
Cached:          4096000 kB
SwapTotal:       2048000 kB
SwapFree:        1536000 kB
`;
  const mem = parseProcMeminfo(sample);
  assert.equal(mem.total, 16384000 * 1024);
  assert.equal(mem.available, 8192000 * 1024);
  assert.equal(mem.used, (16384000 - 8192000) * 1024);
  assert.equal(mem.swapUsed, (2048000 - 1536000) * 1024);
});

test('parseProcLoadavg extracts 1m/5m/15m and running/total procs', () => {
  const load = parseProcLoadavg('1.25 0.95 0.80 3/214 19842');
  assert.equal(load.load1, 1.25);
  assert.equal(load.load5, 0.95);
  assert.equal(load.load15, 0.8);
  assert.equal(load.runningProcs, 3);
  assert.equal(load.totalProcs, 214);
});

test('parseProcDiskstats filters physical block devices and ignores partitions/loop', () => {
  const sample = `
   7       0 loop0 0 0 0 0 0 0 0 0 0 0 0
 259       0 nvme0n1 1200 0 24000 400 800 0 16000 300 0 500 700
 259       1 nvme0n1p1 1100 0 22000 380 790 0 15800 290 0 480 670
   8       0 sda 500 0 8000 120 200 0 4000 90 0 150 210
`;
  const disks = parseProcDiskstats(sample);
  assert.equal(disks.length, 2);
  assert.equal(disks[0].name, 'nvme0n1');
  assert.equal(disks[0].sectorsRead, 24000);
  assert.equal(disks[1].name, 'sda');
});

test('parseProcNetDev extracts RX/TX bytes and loopback flag', () => {
  const sample = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 1000000    1000    0    0    0     0          0         0  1000000    1000    0    0    0     0       0          0
  eth0: 5242880    4200    1    0    0     0          0         0  2097152    2100    0    0    0     0       0          0
`;
  const nets = parseProcNetDev(sample);
  assert.equal(nets.length, 2);
  assert.equal(nets[0].isLoopback, true);
  assert.equal(nets[1].name, 'eth0');
  assert.equal(nets[1].rxBytes, 5242880);
  assert.equal(nets[1].txBytes, 2097152);
});

test('parseProcessStat handles process names with spaces/parentheses', () => {
  const stat = '1234 (my (worker)) S 1 1234 1234 0 -1 4194304 100 0 0 0 150 45 0 0 20 0 4 0 1000 10485760 512 18446744073709551615';
  const proc = parseProcessStat(stat, '/usr/bin/node\0server.js\0', 4096);
  assert.equal(proc.pid, 1234);
  assert.equal(proc.name, 'my (worker)');
  assert.equal(proc.state, 'S');
  assert.equal(proc.cpuTicks, 195);
  assert.equal(proc.threads, 4);
  assert.equal(proc.rssBytes, 512 * 4096);
  assert.equal(proc.command, '/usr/bin/node server.js');
});

test('parseCpuInfo extracts model, cache size, core count, and virtualization', () => {
  const cpuinfo = `processor\t: 0
vendor_id\t: GenuineIntel
model name\t: Intel(R) Core(TM) i7-13700H
cache size\t: 24576 KB
flags\t\t: fpu vme de pse tsc vmx avx2

processor\t: 1
vendor_id\t: GenuineIntel
model name\t: Intel(R) Core(TM) i7-13700H
cache size\t: 24576 KB
flags\t\t: fpu vme de pse tsc vmx avx2
`;
  const parsed = parseCpuInfo(cpuinfo);
  assert.equal(parsed.model, 'Intel(R) Core(TM) i7-13700H');
  assert.equal(parsed.cacheSize, '24576 KB');
  assert.equal(parsed.physicalCores, 2);
  assert.equal(parsed.virtualization, 'Intel VT-x');
});

