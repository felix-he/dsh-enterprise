// 已装插件列举：只读 node_modules 包名与 version
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';

import { listInstalledWebPlugins } from '../../src/plugin/list-installed-web-plugins.js';

describe('listInstalledWebPlugins', () => {
  it('读取 profiles/web/node_modules 下包名与 version', () => {
    const root = mkdtempSync(join(tmpdir(), 'ch-plg-'));
    const nm = join(root, 'profiles', 'web', 'node_modules', 'hello');
    mkdirSync(nm, { recursive: true });
    writeFileSync(join(nm, 'package.json'), JSON.stringify({ name: 'hello', version: '2.0.0' }));
    expect(listInstalledWebPlugins(root)).toEqual({
      plugins: [{ name: 'hello', version: '2.0.0' }],
    });
  });
});
