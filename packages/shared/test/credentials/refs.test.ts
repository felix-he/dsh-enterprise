import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { injectCredentialRef, removeCredentialRef } from '../../src/credentials/refs.js';

describe('credential-refs', () => {
  it('新建文件注入 ENTERPRISE_KB', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cred-'));
    const path = join(dir, '.credentials.yaml');
    injectCredentialRef(path, 'ENTERPRISE_KB', 'kct-token');
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8')).toContain('ENTERPRISE_KB: kct-token');
  });

  it('removeCredentialRef 幂等', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cred-'));
    const path = join(dir, '.credentials.yaml');
    injectCredentialRef(path, 'ENTERPRISE_SUBMIT', 'submit');
    removeCredentialRef(path, 'ENTERPRISE_SUBMIT');
    expect(readFileSync(path, 'utf8')).not.toContain('ENTERPRISE_SUBMIT');
    removeCredentialRef(path, 'ENTERPRISE_SUBMIT');
  });
});
