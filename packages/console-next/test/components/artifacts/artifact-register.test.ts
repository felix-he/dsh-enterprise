import { describe, expect, it } from 'vitest';
import { artifactRegisterImpacts } from '../../../src/components/artifacts/RegisterArtifactButton';

describe('装配包登记确认文案', () => {
  it('写明立即成为全员最新，并带上清单里的版本和桌面锚', () => {
    expect(
      artifactRegisterImpacts({
        artifactId: 'ent-distro',
        version: '0.4.0',
        desktopVersion: '1.8.0',
      }),
    ).toEqual(['登记后这份装配包立即成为全员最新。', '版本 0.4.0，桌面版本锚 1.8.0。']);
  });
});
