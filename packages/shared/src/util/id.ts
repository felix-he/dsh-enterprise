/**
 * @file uuidv7 生成器
 * @desc RFC 9562 时间有序 UUID（零依赖自实现，见 07 选型纪律）。结构：unix_ts_ms(48bit) |
 *   ver=0111(4bit) | rand_a(12bit, 同毫秒单调递增) | var=10(2bit) | rand_b(62bit)
 * @author felix-he
 */
import { randomBytes } from 'node:crypto';

let lastTs = -1;
let lastRandA = -1;

/**
 * 生成时间有序 UUID（同毫秒内 rand_a 单调递增）
 */
export function uuidv7(): string {
  let ts = Date.now();
  let randA: number;
  if (ts === lastTs) {
    randA = lastRandA + 1;
    if (randA > 0x0fff) {
      // 同毫秒 4096 个 ID 用尽：自旋等下一毫秒（单线程事件循环内实际不可达）
      do {
        ts = Date.now();
      } while (ts === lastTs);
      randA = randomBytes(2).readUInt16BE(0) & 0x0fff;
    }
  } else {
    randA = randomBytes(2).readUInt16BE(0) & 0x0fff;
  }
  lastTs = ts;
  lastRandA = randA;

  const bytes = Buffer.alloc(16);
  bytes.writeUInt32BE(Math.floor(ts / 0x10000), 0); // ts 高 32bit
  bytes.writeUInt16BE(ts & 0xffff, 4); // ts 低 16bit
  bytes.writeUInt16BE((0x7 << 12) | randA, 6); // ver + rand_a
  const randB = randomBytes(8);
  randB.writeUInt8((randB.readUInt8(0) & 0x3f) | 0x80, 0); // var=10 + rand_b 高 6bit
  randB.copy(bytes, 8);

  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}
