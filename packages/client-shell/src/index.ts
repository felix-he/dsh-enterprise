/**
 * @file CLI 入口
 * @desc dsh-ent 命令装配（commander）：login / sync / start / copy 子命令分发入口
 * @author felix-he
 */
import { Command } from 'commander';
import { cmdLogin } from './login.js';
import { cmdSync } from './sync/command.js';
import { cmdStart } from './start.js';
import { cmdCopy } from './copy.js';

const program = new Command();

program.name('dsh-ent').description('DSH 企业发行版客户端壳').version('0.1.0');

program
  .command('login')
  .description('企业认证登录')
  .option('-u, --username <username>', '用户名（省略则交互输入）')
  .option('-p, --password <password>', '密码（省略则交互输入）')
  .action(cmdLogin);
program
  .command('sync')
  .description('拉取权益清单并本地物化（装配包 + preset + 副本 + 凭据）')
  .action(cmdSync);
program.command('start').description('启动本地 DSH 桌面（企业 home）').action(cmdStart);
program.command('copy <presetId>').description('创建个人副本（从已发布专家复制）').action(cmdCopy);

program.parse();
