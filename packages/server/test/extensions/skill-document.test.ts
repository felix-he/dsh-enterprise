/**
 * @file 技能 SKILL.md 解析单测
 * @desc parseSkillDocumentText 布尔与正文矩阵；reviewSkillVersion 缺文件不抛。
 * @author felix-he
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { packSkillDir } from '@dsh-enterprise/shared';
import { parseSkillDocumentText, reviewSkillVersion } from '../../src/extensions/skill-document.js';

const tempDirs: string[] = [];
const newTempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

let dataRoot: string;
const prevDataDir = process.env.DATA_DIR;

beforeAll(() => {
  dataRoot = newTempDir('skill-doc-data-');
  process.env.DATA_DIR = dataRoot;
});

afterAll(() => {
  if (prevDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = prevDataDir;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('parseSkillDocumentText', () => {
  it('围栏后正文与 trim 首行换行', () => {
    const text = `---\nname: demo\ndisable-model-invocation: true\nuser-invocable: false\n---\n\n# Title\n\nbody\n`;
    const doc = parseSkillDocumentText(text);
    expect(doc.body).toBe('# Title\n\nbody\n');
    expect(doc.properties.map((item) => item.key)).toEqual([
      'name',
      'disable-model-invocation',
      'user-invocable',
    ]);
    expect(doc.properties.find((item) => item.key === 'user-invocable')?.value).toBe('false');
    expect(doc.modelInvocation).toBe('disabled');
    expect(doc.userInvocable).toBe('disabled');
  });

  it('多行 description 进入 properties，正文保留管道表', () => {
    const doc = parseSkillDocumentText(`---
name: trade-approval
description: |
  第一行
  第二行
user-invocable: false
---

| 关键词 | 动作 |
| --- | --- |
| 审核 | 执行 |
`);
    expect(doc.properties.find((item) => item.key === 'description')?.value).toBe(
      '第一行\n第二行\n',
    );
    const body = doc.body ?? '';
    expect(body).toContain('| 关键词 | 动作 |');
    expect(body.startsWith('---')).toBe(false);
    expect(doc.userInvocable).toBe('disabled');
  });

  it('真值 false 与 yes/on/1 大小写不敏感', () => {
    const allowed = parseSkillDocumentText(`---\ndisable-model-invocation: "false"\n---\n\nx`);
    expect(allowed.modelInvocation).toBe('allowed');
    const userOn = parseSkillDocumentText(`---\nuser-invocable: YES\n---\n\nx`);
    expect(userOn.userInvocable).toBe('enabled');
    expect(userOn.properties.find((item) => item.key === 'user-invocable')?.value).toBe('YES');
    const modelOff = parseSkillDocumentText(`---\ndisable-model-invocation: Off\n---\n\nx`);
    expect(modelOff.modelInvocation).toBe('allowed');
  });

  it('缺席或非法布尔为 undeclared', () => {
    const noFence = parseSkillDocumentText('# only\n');
    expect(noFence.body).toBe('# only\n');
    expect(noFence.modelInvocation).toBe('undeclared');
    expect(noFence.userInvocable).toBe('undeclared');
    const bad = parseSkillDocumentText(`---\nuser-invocable: maybe\n---\n\nx`);
    expect(bad.userInvocable).toBe('undeclared');
  });

  it('缺结束围栏时全文为 body', () => {
    const doc = parseSkillDocumentText('---\nname: x\nno close');
    expect(doc.body).toBe('---\nname: x\nno close');
    expect(doc.modelInvocation).toBe('undeclared');
  });
});

describe('reviewSkillVersion', () => {
  it('可读 SKILL.md 往返 marker', async () => {
    const skillRoot = newTempDir('skill-doc-src-');
    const skillDir = join(skillRoot, 'demo-skill');
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      `---\nname: demo-skill\n---\n\n# demo\n\nmarker-abc\n`,
      'utf8',
    );
    const packed = packSkillDir(skillDir);
    const rel = join('extensions', 'skill-doc', '1.tar');
    const tarAbs = join(dataRoot, rel);
    mkdirSync(dirname(tarAbs), { recursive: true });
    writeFileSync(tarAbs, packed.tarBuffer);

    const doc = await reviewSkillVersion(rel, 'demo-skill', packed.sha256);
    expect(doc.body).toContain('marker-abc');
    expect(doc.modelInvocation).toBe('undeclared');
  });

  it('包内无匹配技能目录时 body null', async () => {
    const skillRoot = newTempDir('skill-doc-empty-');
    const skillDir = join(skillRoot, 'empty-skill');
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, 'SKILL.md'), `---\nname: empty-skill\n---\n\nx\n`, 'utf8');
    const packed = packSkillDir(skillDir);
    const rel = join('extensions', 'skill-doc-empty', '1.tar');
    const tarAbs = join(dataRoot, rel);
    mkdirSync(dirname(tarAbs), { recursive: true });
    writeFileSync(tarAbs, packed.tarBuffer);

    const doc = await reviewSkillVersion(rel, 'other-skill', packed.sha256);
    expect(doc.body).toBeNull();
    expect(doc.userInvocable).toBe('undeclared');
  });

  it('损坏 tar 路径不抛', async () => {
    const doc = await reviewSkillVersion(
      join('extensions', 'missing', '9.tar'),
      'x',
      'missing-sha',
    );
    expect(doc.body).toBeNull();
    expect(existsSync(join(dataRoot, 'extensions', 'missing', '9.tar'))).toBe(false);
  });
});
