/**
 * @file 容器日志读取官方启动令牌
 * @desc 生产从 docker logs 取输出；测试可注入 reader，不跑真实 Docker。
 * @author felix-he
 */
import type { ContainerEngine } from '../container/engine.js';
import { parseWebLaunchTokenFromLogText } from './parse-dsh-web-line.js';

export type ContainerLogReader = (containerId: string) => Promise<string>;

/** 默认实现：经容器引擎读取日志 */
export function createEngineWebLaunchTokenReader(engine: ContainerEngine): ContainerLogReader {
  /** 委托容器引擎读取日志 */
  return (containerId) => engine.readLogs(containerId);
}

export type WebLaunchTokenReader = (containerId: string) => Promise<string | null>;

/** 读日志解析启动令牌的结果：有令牌、已读但无令牌、或日志不可读 */
export type WebLaunchTokenProbe =
  { status: 'token'; token: string } | { status: 'absent' } | { status: 'unreadable' };

/**
 * 区分「日志已读且无令牌」与「读日志失败」；供保活与拉起判定 boot_failed 使用。
 */
export async function probeWebLaunchTokenFromLogs(
  readLogs: ContainerLogReader,
  containerId: string,
): Promise<WebLaunchTokenProbe> {
  let text: string;
  try {
    text = await readLogs(containerId);
  } catch {
    return { status: 'unreadable' };
  }
  const token = parseWebLaunchTokenFromLogText(text);
  return token ? { status: 'token', token } : { status: 'absent' };
}

/**
 * 从容器日志解析官方启动令牌；读日志失败、读不到或解析失败均返回 null（不抛错、不带日志正文）。
 */
export async function readWebLaunchTokenFromLogs(
  readLogs: ContainerLogReader,
  containerId: string,
): Promise<string | null> {
  const probe = await probeWebLaunchTokenFromLogs(readLogs, containerId);
  return probe.status === 'token' ? probe.token : null;
}
