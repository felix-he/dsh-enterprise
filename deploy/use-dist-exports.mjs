/**
 * @file 生产包导出改写
 * @desc 开发态导出指向 TypeScript 源文件。运行镜像改为同结构的 dist，供 node 直接加载。
 * @author felix-he
 */
import { readFileSync, writeFileSync } from 'node:fs';

const replacements = [
  [
    'packages/shared/package.json',
    {
      '.': './dist/index.js',
      './semver': './dist/util/semver.js',
      './kb/wikilink': './dist/kb/wikilink.js',
      './kb/backlinks': './dist/kb/backlinks.js',
    },
  ],
  [
    'packages/cloud-host/package.json',
    {
      '.': './dist/index.js',
      './client': './dist/client.js',
      './types': './dist/types.js',
      './staged-tar': './dist/plugin/staged-tar.js',
      './plugin-request': './dist/plugin/request-file.js',
      './config': './dist/config.js',
    },
  ],
];

for (const [file, exports] of replacements) {
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  pkg.exports = exports;
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
}
