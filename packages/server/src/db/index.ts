/**
 * @file 数据库连接
 * @desc pg Pool + drizzle 实例：连接串取 env DATABASE_URL；schema 全量注入供关系查询。
 * @author felix-he
 */
import '../env.js';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export const db = drizzle(pool, { schema });
