import { describe, expect, it } from 'vitest';
import { createDockerCliEngine } from '../../src/container/engine.js';

describe('docker exec 用户', () => {
  it('传入 uid:gid 时带 -u，省略时不带', async () => {
    const calls: string[][] = [];
    const engine = createDockerCliEngine(async (args) => {
      calls.push(args);
      return { code: 0, stdout: '', stderr: '' };
    });
    await engine.exec('cid', 'true', { user: '1000:1000' });
    await engine.exec('cid', 'true');
    expect(calls[0]).toEqual(['exec', '-u', '1000:1000', 'cid', 'sh', '-c', 'true']);
    expect(calls[1]).toEqual(['exec', 'cid', 'sh', '-c', 'true']);
  });
});
