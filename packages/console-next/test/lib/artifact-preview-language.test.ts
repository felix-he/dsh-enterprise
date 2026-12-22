/**
 * @file 装配包预览语言映射单测
 * @desc basename 扩展名到 CodeMirror 语言种类。
 * @author felix
 */
import { describe, expect, it } from 'vitest';

import { artifactPreviewLanguage } from '../../src/lib/artifact-preview-language';

describe('artifactPreviewLanguage', () => {
  it('json 与脚本族', () => {
    expect(artifactPreviewLanguage('pkg/data.JSON')).toBe('json');
    expect(artifactPreviewLanguage('a.js')).toBe('javascript');
    expect(artifactPreviewLanguage('b.mjs')).toBe('javascript');
    expect(artifactPreviewLanguage('c.jsx')).toBe('javascript-jsx');
    expect(artifactPreviewLanguage('d.ts')).toBe('javascript-typescript');
    expect(artifactPreviewLanguage('e.tsx')).toBe('javascript-jsx-typescript');
  });

  it('样式、标记与配置', () => {
    expect(artifactPreviewLanguage('x.css')).toBe('css');
    expect(artifactPreviewLanguage('x.html')).toBe('html');
    expect(artifactPreviewLanguage('x.yml')).toBe('yaml');
    expect(artifactPreviewLanguage('x.YAML')).toBe('yaml');
    expect(artifactPreviewLanguage('readme.md')).toBe('markdown');
  });

  it('plain：txt、无扩展名、无 basename 点', () => {
    expect(artifactPreviewLanguage('notes.txt')).toBe('plain');
    expect(artifactPreviewLanguage('enterprise/LICENSE')).toBe('plain');
    expect(artifactPreviewLanguage('.hidden')).toBe('plain');
    expect(artifactPreviewLanguage('Makefile')).toBe('plain');
  });

  it('未知扩展名为 plain', () => {
    expect(artifactPreviewLanguage('foo.bin')).toBe('plain');
  });
});
