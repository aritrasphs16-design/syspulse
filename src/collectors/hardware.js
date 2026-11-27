import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Parses `/proc/cpuinfo` to extract CPU model, cache size, core count, and virtualization flags.
 */
export function parseCpuInfo(content) {
  const blocks = content.trim().split(/\r?\n\r?\n/);
  const first = blocks[0] || '';
  const getField = (name) => {
    const match = new RegExp(`^${name}\\s*:\\s*(.+)$`, 'im').exec(first);
    return match ? match[1].trim() : null;
  };

  const flagsStr = getField('flags') || getField('Features') || '';
  const flags = flagsStr.split(/\s+/).filter(Boolean);
  const virtualization = flags.includes('vmx')
    ? 'Intel VT-x'
    : flags.includes('svm')
      ? 'AMD-V'
      : null;

  return {
    model: getField('model name') || getField('Hardware') || 'Unknown CPU',
    vendor: getField('vendor_id') || 'Unknown',
    cacheSize: getField('cache size') || null,
    physicalCores: blocks.filter((b) => b.includes('processor')).length || 1,
    virtualization,
  };
}

/**
 * Reads DMI/SMBIOS metadata from `/sys/class/dmi/id/*` on Linux.
 */
async function readDmiInfo(sysRoot = '/sys') {
  const dmiDir = path.join(sysRoot, 'class', 'dmi', 'id');
  const readOne = async (file) => {
    try {
      return (await fs.readFile(path.join(dmiDir, file), 'utf8')).trim();
    } catch {
      return null;
    }
  };

  const [vendor, product, biosVersion, biosDate] = await Promise.all([
    readOne('sys_vendor'),
    readOne('product_name'),
    readOne('bios_version'),
    readOne('bios_date'),
  ]);

  if (!vendor && !product && !biosVersion) return null;
  return { vendor, product, biosVersion, biosDate };
}

/**
 * Reads block device media types (NVMe/SSD vs HDD) from `/sys/block/<dev>/queue/rotational`.
 */
async function readStorageInventory(sysRoot = '/sys') {
  const blockDir = path.join(sysRoot, 'block');
  try {
    const entries = await fs.readdir(blockDir);
    const devices = [];
    for (const dev of entries) {
      if (/^(loop|ram|dm-)/.test(dev)) continue;
      try {
        const rot = (await fs.readFile(path.join(blockDir, dev, 'queue', 'rotational'), 'utf8')).trim();
        const sizeSectors = Number(
          (await fs.readFile(path.join(blockDir, dev, 'size'), 'utf8').catch(() => '0')).trim()
        );
        devices.push({
          name: dev,
          media: dev.startsWith('nvme') ? 'NVMe SSD' : rot === '0' ? 'SSD' : 'HDD',
          sizeGB: Number(((sizeSectors * 512) / 1024 ** 3).toFixed(1)),
        });
      } catch {
        // Ignore unreadable device
      }
    }
    return devices;
  } catch {
    return [];
  }
}

/**
 * Reads network interface link state and speed from `/sys/class/net/<iface>`.
 */
async function readNetworkInventory(sysRoot = '/sys') {
  const netDir = path.join(sysRoot, 'class', 'net');
  try {
    const entries = await fs.readdir(netDir);
    const ifaces = [];
    for (const name of entries) {
      if (name === 'lo') continue;
      const operstate = await fs
        .readFile(path.join(netDir, name, 'operstate'), 'utf8')
        .then((s) => s.trim())
        .catch(() => 'unknown');
      const speedRaw = await fs
        .readFile(path.join(netDir, name, 'speed'), 'utf8')
        .then((s) => Number(s.trim()))
        .catch(() => -1);
      ifaces.push({
        name,
        operstate,
        speedMbps: speedRaw > 0 ? speedRaw : null,
      });
    }
    return ifaces;
  } catch {
    return [];
  }
}

/**
 * Collects full hardware & BIOS inventory (Linux sysfs/procfs or cross-platform fallback).
 */
export async function collectHardwareInventory({ useSimulator = false, procRoot = '/proc', sysRoot = '/sys' } = {}) {
  if (useSimulator) {
    const cpus = os.cpus();
    return {
      source: 'host-os+sim',
      dmi: {
        vendor: 'HP Inc. (Simulated)',
        product: 'ProLiant / EliteBook Workstation',
        biosVersion: 'U70 Ver. 01.14.00',
        biosDate: '2025-09-12',
      },
      cpu: {
        model: cpus[0]?.model || 'Simulated x86_64 Processor',
        vendor: 'GenuineIntel',
        cacheSize: '16384 KB',
        physicalCores: cpus.length || 4,
        speedMHz: cpus[0]?.speed || 2800,
        virtualization: 'Intel VT-x',
      },
      storage: [
        { name: 'nvme0n1', media: 'NVMe SSD', sizeGB: 512.0 },
      ],
      network: [
        { name: 'eth0', operstate: 'up', speedMbps: 1000 },
      ],
    };
  }

  const [cpuInfoRaw, dmi, storage, network] = await Promise.all([
    fs.readFile(path.join(procRoot, 'cpuinfo'), 'utf8').catch(() => ''),
    readDmiInfo(sysRoot),
    readStorageInventory(sysRoot),
    readNetworkInventory(sysRoot),
  ]);

  const cpu = parseCpuInfo(cpuInfoRaw);
  cpu.speedMHz = os.cpus()[0]?.speed || null;

  return {
    source: 'linux-sysfs',
    dmi: dmi || { vendor: 'Unknown', product: 'Linux Host', biosVersion: null, biosDate: null },
    cpu,
    storage,
    network,
  };
}

