/**
 * @file 写入启动器资产源指纹
 * @desc 镜像构建在 Linux 上调用。先把 vendor 里的三个 DLL 拷到 host 根（与 build.ps1 相同），
 *   再按本机绝对路径写下源指纹，运行时封装才不会去调用 powershell。
 * @author felix-he
 */
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordGuiSourceFingerprints } from '../src/desktop-packages/build.js';

const hostDir = fileURLToPath(new URL('../../client-shell/host/', import.meta.url));
const vendorDlls = [
  'Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll',
  'WebView2Loader.dll',
];

for (const name of vendorDlls) {
  await copyFile(join(hostDir, 'vendor', name), join(hostDir, name));
}
await recordGuiSourceFingerprints();
console.log('启动器资产源指纹已写入');
