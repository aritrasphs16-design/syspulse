/**
 * Evaluates system samples against configurable hardware/OS thresholds
 * and produces actionable troubleshooting hints.
 */
export class DiagnosticsEngine {
  constructor(thresholds = {}) {
    this.thresholds = {
      cpuWarn: thresholds.cpuWarn ?? 85,
      cpuCrit: thresholds.cpuCrit ?? 95,
      iowaitWarn: thresholds.iowaitWarn ?? 25,
      memWarn: thresholds.memWarn ?? 85,
      memCrit: thresholds.memCrit ?? 95,
      swapWarn: thresholds.swapWarn ?? 50,
      tempWarn: thresholds.tempWarn ?? 75,
      tempCrit: thresholds.tempCrit ?? 85,
      loadPerCoreWarn: thresholds.loadPerCoreWarn ?? 1.5,
    };
    this.recentAlerts = [];
    this.maxRecent = 50;
  }

  evaluate(sample, cpuCores = 1) {
    const active = [];
    const ts = sample.timestamp;

    if (sample.cpu.total >= this.thresholds.cpuCrit) {
      active.push(makeAlert('critical', 'cpu', `CPU usage critical at ${sample.cpu.total}%`, 'Inspect top CPU-consuming processes or runaway threads.', ts));
    } else if (sample.cpu.total >= this.thresholds.cpuWarn) {
      active.push(makeAlert('warning', 'cpu', `CPU usage elevated at ${sample.cpu.total}%`, 'Monitor workload spikes and thread contention.', ts));
    }

    if (sample.cpu.iowait >= this.thresholds.iowaitWarn) {
      active.push(makeAlert('warning', 'iowait', `High CPU I/O wait (${sample.cpu.iowait}%)`, 'Storage subsystem may be saturated; check disk IOPS and queue depth.', ts));
    }

    if (sample.mem.usedPercent >= this.thresholds.memCrit) {
      active.push(makeAlert('critical', 'memory', `Memory usage critical at ${sample.mem.usedPercent}%`, 'OOM risk: check RSS growth and memory leaks in top processes.', ts));
    } else if (sample.mem.usedPercent >= this.thresholds.memWarn) {
      active.push(makeAlert('warning', 'memory', `Memory usage elevated at ${sample.mem.usedPercent}%`, 'Consider freeing page cache or tuning application heap limits.', ts));
    }

    if (sample.mem.swapPercent >= this.thresholds.swapWarn) {
      active.push(makeAlert('warning', 'swap', `Swap utilization at ${sample.mem.swapPercent}%`, 'Active swapping degrades latency; verify RAM pressure.', ts));
    }

    if (sample.maxTempC !== null && sample.maxTempC >= this.thresholds.tempCrit) {
      active.push(makeAlert('critical', 'thermal', `Thermal critical at ${sample.maxTempC}°C`, 'Thermal throttling likely; check cooling fans and airflow.', ts));
    } else if (sample.maxTempC !== null && sample.maxTempC >= this.thresholds.tempWarn) {
      active.push(makeAlert('warning', 'thermal', `Thermal elevated at ${sample.maxTempC}°C`, 'Sensor approaching thermal threshold.', ts));
    }

    const loadRatio = sample.load.load1 / Math.max(1, cpuCores);
    if (loadRatio >= this.thresholds.loadPerCoreWarn) {
      active.push(makeAlert('warning', 'load', `Load average ${sample.load.load1} (${loadRatio.toFixed(2)}x cores)`, 'Runnable queue exceeds CPU core count.', ts));
    }

    for (const alert of active) {
      const last = this.recentAlerts[0];
      if (!last || last.component !== alert.component || last.severity !== alert.severity || ts - last.ts > 15_000) {
        this.recentAlerts.unshift(alert);
        if (this.recentAlerts.length > this.maxRecent) {
          this.recentAlerts.length = this.maxRecent;
        }
      }
    }

    const status = active.some((a) => a.severity === 'critical')
      ? 'critical'
      : active.length > 0
        ? 'warning'
        : 'healthy';

    return { status, active, recent: this.recentAlerts };
  }
}

function makeAlert(severity, component, message, hint, ts) {
  return { severity, component, message, hint, ts };
}

