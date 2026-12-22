import { describe, expect, it } from 'vitest';
import { createControlPlaneCliTarFetcher } from '../../src/plugin/fetch-cli-tar.js';

function fetchReturning(status: number, body: string | Uint8Array): typeof fetch {
  return (async () =>
    new Response(body, {
      status,
      headers: { 'content-type': 'application/octet-stream' },
    })) as typeof fetch;
}

describe('createControlPlaneCliTarFetcher', () => {
  it('未发布返回 null，成功返回字节，其它状态抛错', async () => {
    const missing = createControlPlaneCliTarFetcher({
      controlPlaneUrl: 'http://cp.example/',
      token: 't',
      fetchImpl: fetchReturning(404, ''),
    });
    await expect(missing('@local/demo')).resolves.toBeNull();

    const ok = createControlPlaneCliTarFetcher({
      controlPlaneUrl: 'http://cp.example',
      token: 't',
      fetchImpl: fetchReturning(200, Buffer.from('tar-bytes')),
    });
    const buf = await ok('demo');
    expect(buf?.toString()).toBe('tar-bytes');

    const failed = createControlPlaneCliTarFetcher({
      controlPlaneUrl: 'http://cp.example',
      token: 't',
      fetchImpl: fetchReturning(409, ''),
    });
    await expect(failed('demo')).rejects.toThrow(/cli_tar_409/);
  });
});
