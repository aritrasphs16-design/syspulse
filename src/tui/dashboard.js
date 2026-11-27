import readline from 'node:readline';

const SPARK_CHARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

export function sparkline(values, width = 28) {
  const slice = values.slice(-width);
  if (slice.length === 0) return ' '.repeat(width);
  const max = Math.max(100, ...slice);
  return slice
    .map((v) => {
      const idx = Math.min(SPARK_CHARS.length - 1, Math.max(0, Math.floor((v / max) * (SPARK_CHARS.length - 1))));
      return SPARK_CHARS[idx];
    })
    .join('')
    .padStart(width, ' ');
}

export function bar(percent, width = 24) {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * width);
  return `[${'█'.repeat(filled)}${'░'.repeat(width - filled)}]`;
}

export async function runTui({ collector, store, diagnostics, intervalMs = 1000 }) {
  const host = collector.getHostInfo();
  await collector.collect(); // initial baseline

  let running = true;
  const cleanup = () => {
    running = false;
    process.stdout.write('\x1b[?25h\n'); // show cursor
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false);
      process.stdin.pause();
    }
  };

  if (process.stdin.isTTY) {
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.on('keypress', (_, key) => {
      if (key && (key.name === 'q' || (key.ctrl && key.name === 'c'))) {
        cleanup();
        process.exit(0);
      }
    });
  }

  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });

  process.stdout.write('\x1b[?25l'); // hide cursor

  while (running) {
    const sample = await collector.collect();
    store.record(sample);
    const alerts = diagnostics.evaluate(sample, host.cpuCores);
    const history = store.getHistory('1s');

    const cpuSeries = history.map((h) => h.cpu);
    const memSeries = history.map((h) => h.memPct);

    const lines = [
      '\x1b[2J\x1b[H', // clear screen & home
      `\x1b[1;36mSysPulse TUI\x1b[0m  |  ${host.hostname} (${host.platform}/${host.arch})  |  source: ${sample.source}  |  status: ${colorStatus(alerts.status)}`,
      '─'.repeat(86),
      `CPU  ${bar(sample.cpu.total)} ${sample.cpu.total.toFixed(1).padStart(5)}%   |  ${sparkline(cpuSeries, 30)}`,
      `MEM  ${bar(sample.mem.usedPercent)} ${sample.mem.usedPercent.toFixed(1).padStart(5)}%   |  ${sparkline(memSeries, 30)}`,
      `LOAD 1m: ${sample.load.load1.toFixed(2)}  5m: ${sample.load.load5.toFixed(2)}  15m: ${sample.load.load15.toFixed(2)}  |  TEMP: ${sample.maxTempC !== null ? `${sample.maxTempC}°C` : 'N/A'}  |  CTXT: ${sample.ctxtPerSec}/s`,
      `DISK R: ${sample.disk.readMBs} MB/s  W: ${sample.disk.writeMBs} MB/s  (${sample.disk.iops} IOPS)  |  NET RX: ${sample.net.rxMbps} Mbps  TX: ${sample.net.txMbps} Mbps`,
      '─'.repeat(86),
      '\x1b[1mTop Processes (RSS)\x1b[0m',
      'PID     NAME             STATE   THREADS   RSS(MB)   COMMAND',
      ...sample.processes.slice(0, 7).map((p) => {
        const rssMb = (p.rssBytes / (1024 * 1024)).toFixed(1);
        return `${String(p.pid).padEnd(7)} ${p.name.slice(0, 16).padEnd(16)} ${p.state.padEnd(7)} ${String(p.threads).padEnd(9)} ${rssMb.padStart(7)}   ${p.command.slice(0, 32)}`;
      }),
      '─'.repeat(86),
      alerts.active.length
        ? `\x1b[33mAlerts:\x1b[0m ${alerts.active.map((a) => `[${a.severity}] ${a.message}`).join(' | ')}`
        : '\x1b[32mAlerts:\x1b[0m All subsystems nominal.',
      '\x1b[90mPress "q" or Ctrl+C to exit.\x1b[0m',
    ];

    process.stdout.write(lines.join('\n'));
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

function colorStatus(status) {
  if (status === 'critical') return '\x1b[1;31mCRITICAL\x1b[0m';
  if (status === 'warning') return '\x1b[1;33mWARNING\x1b[0m';
  return '\x1b[1;32mHEALTHY\x1b[0m';
}

