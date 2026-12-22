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

/**
 * 从容器日志解析官方启动令牌；读日志失败、读不到或解析失败均返回 null（不抛错、不带日志正文）。
 */
export async function readWebLaunchTokenFromLogs(
  readLogs: ContainerLogReader,
  containerId: string,
): Promise<string | null> {
  let text: string;
  try {
    text = await readLogs(containerId);
  } catch {
    return null;
  }
  return parseWebLaunchTokenFromLogText(text);
}
