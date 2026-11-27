import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RingBuffer, TieredStore } from '../src/storage/ringBuffer.js';

function makeSample(i) {
  return {
    timestamp: 1_700_000_000_000 + i * 1000,
    cpu: { total: 20 + (i % 10), user: 15, system: 4, iowait: 1 },
    mem: { usedPercent: 50, swapPercent: 5 },
    load: { load1: 1.2 },
    disk: { readMBs: 2, writeMBs: 1, iops: 30 },
    net: { rxMbps: 4, txMbps: 2 },
    maxTempC: 55,
  };
}

test('RingBuffer overwrites oldest items when capacity is exceeded', () => {
  const rb = new RingBuffer(3);
  rb.push(1);
  rb.push(2);
  rb.push(3);
  rb.push(4);
  rb.push(5);
  assert.deepEqual(rb.toArray(), [3, 4, 5]);
  assert.equal(rb.latest(), 5);
});

test('TieredStore rolls up 60 1s samples into 1m and 5 1m samples into 5m', () => {
  const store = new TieredStore({ cap1s: 100, cap1m: 10, cap5m: 10 });
  for (let i = 0; i < 300; i += 1) {
    store.record(makeSample(i));
  }
  const stats = store.getStats();
  assert.equal(stats['1s'].count, 100);
  assert.equal(stats['1m'].count, 5);
  assert.equal(stats['5m'].count, 1);
});

test('TieredStore persists and reloads state from disk', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'syspulse-test-'));
  try {
    const store1 = new TieredStore({ dataDir: tmpDir });
    store1.record(makeSample(1));
    store1.record(makeSample(2));
    await store1.save();

    const store2 = new TieredStore({ dataDir: tmpDir });
    const loaded = await store2.load();
    assert.equal(loaded, true);
    assert.equal(store2.getHistory('1s').length, 2);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

