/**
 * Formats the latest system sample into Prometheus text exposition format (0.0.4).
 */
export function formatPrometheusMetrics(sample, hostInfo) {
  if (!sample) return '# No samples collected yet\n';

  const host = escapeLabel(hostInfo?.hostname || 'localhost');
  const lines = [
    '# HELP syspulse_cpu_usage_percent Total CPU utilization percentage',
    '# TYPE syspulse_cpu_usage_percent gauge',
    `syspulse_cpu_usage_percent{host="${host}",mode="total"} ${sample.cpu.total}`,
    `syspulse_cpu_usage_percent{host="${host}",mode="user"} ${sample.cpu.user}`,
    `syspulse_cpu_usage_percent{host="${host}",mode="system"} ${sample.cpu.system}`,
    `syspulse_cpu_usage_percent{host="${host}",mode="iowait"} ${sample.cpu.iowait}`,
    '',
    '# HELP syspulse_memory_bytes System memory breakdown in bytes',
    '# TYPE syspulse_memory_bytes gauge',
    `syspulse_memory_bytes{host="${host}",state="total"} ${sample.mem.total}`,
    `syspulse_memory_bytes{host="${host}",state="used"} ${sample.mem.used}`,
    `syspulse_memory_bytes{host="${host}",state="available"} ${sample.mem.available}`,
    `syspulse_memory_bytes{host="${host}",state="cached"} ${sample.mem.cached}`,
    `syspulse_memory_bytes{host="${host}",state="swap_used"} ${sample.mem.swapUsed}`,
    '',
    '# HELP syspulse_load_average System load average',
    '# TYPE syspulse_load_average gauge',
    `syspulse_load_average{host="${host}",window="1m"} ${sample.load.load1}`,
    `syspulse_load_average{host="${host}",window="5m"} ${sample.load.load5}`,
    `syspulse_load_average{host="${host}",window="15m"} ${sample.load.load15}`,
    '',
    '# HELP syspulse_disk_throughput_mb_per_sec Aggregate disk throughput in MB/s',
    '# TYPE syspulse_disk_throughput_mb_per_sec gauge',
    `syspulse_disk_throughput_mb_per_sec{host="${host}",direction="read"} ${sample.disk.readMBs}`,
    `syspulse_disk_throughput_mb_per_sec{host="${host}",direction="write"} ${sample.disk.writeMBs}`,
    '',
    '# HELP syspulse_network_mbps Aggregate non-loopback network throughput in Mbps',
    '# TYPE syspulse_network_mbps gauge',
    `syspulse_network_mbps{host="${host}",direction="rx"} ${sample.net.rxMbps}`,
    `syspulse_network_mbps{host="${host}",direction="tx"} ${sample.net.txMbps}`,
  ];

  if (sample.maxTempC !== null) {
    lines.push(
      '',
      '# HELP syspulse_thermal_celsius Maximum thermal sensor reading in Celsius',
      '# TYPE syspulse_thermal_celsius gauge',
      `syspulse_thermal_celsius{host="${host}"} ${sample.maxTempC}`
    );
  }

  lines.push('');
  return lines.join('\n');
}

function escapeLabel(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

