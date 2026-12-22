/**
 * @file 上传装配包清单判定
 * @desc 标识、版本和桌面版本锚只读包内 build-manifest.json。锚必须等于当前已发布桌面版本，
 *   判定过程不改写清单。
 * @author felix-he
 */
/** 与机器通道登记相同的标识形态 */
const ARTIFACT_ID_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
/** 与机器通道登记相同的版本形态 */
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** build-manifest.json 中登记所读的字段 */
export interface UploadedManifest {
  artifactId?: unknown;
  version?: unknown;
  desktopVersion?: unknown;
}

/** 清单可以进入红线扫描与登记 */
export interface AcceptedManifest {
  ok: true;
  artifactId: string;
  version: string;
  desktopVersion: string;
}

/** 清单不足以登记 */
export interface RejectedManifest {
  ok: false;
  status: 400 | 409;
  error: string;
}

/**
 * 判定上传包内的清单能否登记
 * @param manifest 解析后的清单；文件缺失或 JSON 无法解析时为 null
 * @param currentDesktop 当前已发布的 win-x64 桌面版本；没有则为 null
 * @returns 接受时给出三字段；拒绝时给出状态码与文案
 */
export function decideUploadedManifest(
  manifest: UploadedManifest | null,
  currentDesktop: string | null,
): AcceptedManifest | RejectedManifest {
  if (!manifest) {
    return { ok: false, status: 400, error: '缺少 build-manifest.json（须由官方构建器产出）' };
  }
  const artifactId = typeof manifest.artifactId === 'string' ? manifest.artifactId : '';
  const version = typeof manifest.version === 'string' ? manifest.version : '';
  if (!ARTIFACT_ID_RE.test(artifactId) || !VERSION_RE.test(version)) {
    return { ok: false, status: 400, error: '装配包清单中的标识或版本不合法' };
  }
  if (typeof manifest.desktopVersion !== 'string' || manifest.desktopVersion.length === 0) {
    return { ok: false, status: 409, error: '装配包未记录桌面版本锚，不能登记' };
  }
  if (!currentDesktop) {
    return { ok: false, status: 409, error: '当前没有已发布桌面，不能登记' };
  }
  if (manifest.desktopVersion !== currentDesktop) {
    return {
      ok: false,
      status: 409,
      error: `桌面版本锚 ${manifest.desktopVersion} 与当前已发布桌面 ${currentDesktop} 不一致`,
    };
  }
  return {
    ok: true,
    artifactId,
    version,
    desktopVersion: manifest.desktopVersion,
  };
}
