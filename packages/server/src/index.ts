/**
 * @file 服务进程入口
 * @desc 构建 Fastify 应用并监听；SERVER_HOST / SERVER_PORT 可配（默认 127.0.0.1:3000）。
 * @author felix-he
 */
import './env.js';
import { buildApp } from './app.js';

const app = await buildApp();

const host = process.env.SERVER_HOST ?? '127.0.0.1';
const port = Number(process.env.SERVER_PORT ?? 3000);

await app.listen({ host, port });
