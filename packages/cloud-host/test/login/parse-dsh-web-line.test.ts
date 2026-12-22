import { describe, expect, it } from 'vitest';
import { parseWebLaunchTokenFromLogText } from '../../src/login/parse-dsh-web-line.js';

describe('parseWebLaunchTokenFromLogText', () => {
  it('取最后一次 dsh web 行中的 token', () => {
    const text = [
      'noise',
      'dsh web: http://10.0.0.1:18080/?token=first',
      'dsh web: http://10.0.0.1:18080/?token=last',
    ].join('\n');
    expect(parseWebLaunchTokenFromLogText(text)).toBe('last');
  });

  it('无匹配行时返回 null', () => {
    expect(parseWebLaunchTokenFromLogText('hello\nworld')).toBeNull();
  });
});
