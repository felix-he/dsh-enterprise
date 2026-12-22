/**
 * @file 桌面分发链接复制
 * @desc 剪贴板写入绝对 URL；未配置 serverUrl 时成功 toast 附带浏览器 origin 提示
 * @author TraeCode
 */
import { toast } from 'sonner';

import { copyText } from '@/lib/copy-text';
import { distributionUrl } from '@/lib/desktop-view';

export async function copyDistributionLink(serverUrl: string | null, path: string): Promise<void> {
  const { url, usedBrowserOrigin } = distributionUrl(
    serverUrl,
    typeof window !== 'undefined' ? window.location.origin : '',
    path,
  );
  try {
    await copyText(url);
    if (usedBrowserOrigin) {
      toast.success('已复制', {
        description: '链接使用当前浏览器地址，终端可能无法访问。',
      });
    } else {
      toast.success('已复制');
    }
  } catch {
    toast.error('复制失败');
  }
}
