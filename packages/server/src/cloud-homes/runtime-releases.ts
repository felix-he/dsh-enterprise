/**
 * @file 云端运行时发布来源
 * @desc 已提交的桌面发布记录是待验收版本的持久来源。
 * @author Codex
 */
import { cmpSemver } from '@dsh-enterprise/shared/semver';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { desktopPackages } from '../db/schema.js';
import { PLATFORM } from '../desktop-packages/decisions.js';

/** 当前下发版本优先，其余已发布版本按版本倒序返回。 */
export async function listPublishedCloudReleases(): Promise<string[]> {
  const rows = await db
    .select({ version: desktopPackages.version, current: desktopPackages.isCurrent })
    .from(desktopPackages)
    .where(and(eq(desktopPackages.platform, PLATFORM), eq(desktopPackages.status, 'published')));
  return rows
    .sort((a, b) => Number(b.current) - Number(a.current) || cmpSemver(b.version, a.version))
    .map(({ version }) => version);
}
