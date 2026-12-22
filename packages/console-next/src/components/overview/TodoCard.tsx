/**
 * @file 阻断与待办卡
 * @desc 原型 index.html「阻断与待办」：阻断在前、待处理在后（lib/governance deriveTodos）。
 *   修复动作（登记适配装配包、重新纳入等写操作）在桌面安装包页，条目动作统一为跳转「去处理」
 * @author TraeCode
 */
import { CircleCheckIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

import { EmptyState } from '@/components/common/EmptyState';
import { ListItem } from '@/components/common/ListItem';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { TodoItem } from '@/lib/governance';

export function TodoCard({ todos }: { todos: TodoItem[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>阻断与待办</h2>
        </CardTitle>
        <CardDescription>按影响面排序：阻断发布在前，其次是纳入链路上的待处理项</CardDescription>
        {todos.length > 0 ? (
          <CardAction>
            <Badge>{`${todos.length} 项`}</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      {todos.length === 0 ? (
        <EmptyState
          icon={CircleCheckIcon}
          title="没有阻断与待办"
          desc="待发布桌面版本都可发布，官方新版已纳入；有新提交或新版本时会出现在这里。"
        />
      ) : (
        <ul>
          {todos.map((todo) => (
            <ListItem
              key={todo.key}
              tone={todo.tone}
              title={todo.title}
              desc={todo.desc}
              meta={todo.meta}
              action={
                <Button size="sm" variant="outline" asChild>
                  <Link to="/desktop">去处理</Link>
                </Button>
              }
            />
          ))}
        </ul>
      )}
    </Card>
  );
}
