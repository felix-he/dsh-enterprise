import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isCatalogPluginEntryName,
  marketCacheTarBaseName,
  stagedPluginTarHostPath,
} from '../../src/plugin/staged-tar.js';

describe('stagedPluginTarHostPath', () => {
  it('scoped 包名落成单一路径段', () => {
    expect(isCatalogPluginEntryName('@acme/demo-pkg')).toBe(true);
    expect(marketCacheTarBaseName('@acme/demo-pkg')).toBe('@acme__demo-pkg.cli.tar');
    const homeHostPath = join('homes', 'alice');
    const path = stagedPluginTarHostPath(homeHostPath, '@acme/demo-pkg');
    expect(path).toBe(join(homeHostPath, '.market-cache', '@acme__demo-pkg.cli.tar'));
  });

  it('拒绝带路径的伪造条目名', () => {
    expect(isCatalogPluginEntryName('evil/sub/extra')).toBe(false);
    expect(isCatalogPluginEntryName('https://evil')).toBe(false);
  });
});
