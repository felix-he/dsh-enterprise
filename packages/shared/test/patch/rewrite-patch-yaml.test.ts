import { describe, expect, it } from 'vitest';
import { rewritePatchYaml } from '../../src/patch/rewrite-patch-yaml.js';
import { rewritePatchYaml as packRewritePatchYaml } from '../../../enterprise-plugins/enterprise-publish/lib/pack.js';

const IIFE_PATCH = (id: string) => `- insert:
    - id: preset-${id}
      config:
        plugins:
          - id: skill-filesystem
            config:
              customSkillDirs:
                - !!js |-
                    (() => {
                      if (typeof dshHomePath === 'function') {
                        try { return dshHomePath('preset-bundles', '${id}', 'skills') } catch {}
                      }
                      const home = process.env.DSH_HOME || ''
                      return String(home).replace(/[\\\\/]+$/, '') + '/preset-bundles/${id}/skills'
                    })()
`;

describe('rewritePatchYaml', () => {
  it('两种表达形态改写为 enterprise/presets', () => {
    const { yaml, changed } = rewritePatchYaml(IIFE_PATCH('demo'));
    expect(changed).toBe(true);
    expect(yaml).toContain("dshHomePath('enterprise', 'presets', 'demo', 'skills')");
    expect(yaml).toContain("'/enterprise/presets/demo/skills'");
    expect(yaml).not.toContain('preset-bundles');
  });

  it('与 enterprise-publish pack.js 改写结果一致（防漂移）', () => {
    const sample = IIFE_PATCH('parity-check');
    const a = rewritePatchYaml(sample);
    const b = packRewritePatchYaml(sample);
    expect(a.yaml).toBe(b.yaml);
    expect(a.changed).toBe(b.changed);
  });
});
