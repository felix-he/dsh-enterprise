# JS / TS 代码注释规范（团队版）

> 适用：前端 / Node / 工具库 / 开源项目
> 覆盖：文件头注释 + 函数级注释
> 版本：v1.0 · 2026-11-03

---

## 一、总则

1. 文件头注释放文件**最顶部**；Node CLI 脚本的 `#!/usr/bin/env node` 排第一行，注释紧随其后。
2. 注释一律使用 `/** */` 块注释，不用多行 `//`。
3. **优先 TS 类型，注释只补语义，不重复写类型。**
4. 标签顺序固定，团队统一：`描述 → @param → @returns → @async → @throws → @example → @deprecated/@since/@see`。
5. 修改记录交给 Git，**不写在注释里**。
6. 编码统一 UTF-8，省略 `@encoding`。

---

## 二、文件头注释

### 2.1 标签清单

| 标签                     | 含义             | 使用场景       |
| ------------------------ | ---------------- | -------------- |
| `@file`                | 文件说明         | 必加           |
| `@description / @desc` | 详细描述         | 必加（二选一） |
| `@author`              | 作者（可带邮箱） | 必加           |
| `@date`                | 创建日期         | 可选           |
| `@version`             | 版本号           | 库项目推荐     |
| `@license`             | 开源协议         | 开源项目       |
| `@copyright`           | 版权声明         | 企业项目       |
| `@see`                 | 参考文档/链接    | 可选           |
| `@deprecated`          | 文件废弃提示     | 废弃文件       |
| `@since`               | 起始版本         | 库项目         |

> 不推荐：`@encoding utf-8`（现代工具链默认 utf8）。

### 2.2 模板

**极简版**（内部小工具 / 组件）

```js
/**
 * @file 日期格式化工具
 * @desc 通用时间转换、补零
 * @author 张三
 */
```

**标准业务版**（推荐）

```js
/**
 * @file 用户相关接口请求封装
 * @description 用户登录、信息查询、权限接口
 * @author 张三 <zhangsan@example.com>
 * @date 2026-11-03
 * @version 1.0.0
 * @copyright Copyright (c) 2026 xxx公司
 */
```

**开源 / SDK 版**

```js
/**
 * @file 数组树结构转换工具
 * @description 扁平数组 ↔ 树形结构互转
 * @author 张三 <zhangsan@example.com>
 * @date 2026-11-03
 * @version 1.0.0
 * @license MIT
 * @see https://github.com/xxx/xxx
 */
```

**Node CLI（带 shebang）**

```js
#!/usr/bin/env node
/**
 * @file 构建打包脚本
 * @description 自动打包静态资源、上传 OSS
 * @author 张三
 * @date 2026-11-03
 */
```

**TypeScript 文件头**（标签完全复用）

```ts
/**
 * @file 类型定义：用户基础信息
 * @description User 接口、枚举
 * @author 张三
 */
export interface User {}
```

---

## 三、函数级注释

### 3.1 标签清单

| 标签                     | 用途                               | JS       | TS                          |
| ------------------------ | ---------------------------------- | -------- | --------------------------- |
| 首行文本                 | 函数一句话功能描述                 | ✅       | ✅                          |
| `@param`               | 参数说明（JS 带类型；TS 只写语义） | ✅       | ✅                          |
| `@returns`             | 返回值说明                         | ✅       | ✅                          |
| `@async`               | 标记 async 函数                    | ✅       | ✅                          |
| `@throws / @exception` | 抛错场景                           | ✅       | ✅                          |
| `@example`             | 使用示例                           | 复杂函数 | 复杂函数                    |
| `@deprecated`          | 废弃及替代                         | ✅       | ✅                          |
| `@since`               | 新增版本                           | 可选     | 可选                        |
| `@see`                 | 关联函数/链接                      | 可选     | 可选                        |
| `@template T`          | 泛型说明                           | ❌       | ✅                          |
| `@overload`            | 重载注释                           | ❌       | ✅                          |
| `@private / @internal` | 内部私有                           | ✅       | ✅（TS 优先 `#`/private） |

> ❌ 不推荐：在函数注释里放 `@typedef`、冗余描述、复制类型注解。

### 3.2 模板

**TS 标准函数**（推荐写法，注释极简）

```ts
/**
 * 根据 id 查询用户基础信息
 * @param userId 用户唯一ID
 * @returns 用户基础资料，不存在返回 null
 * @example
 * ```ts
 * const user = await getUserInfo(10001)
 * ```
 */
async function getUserInfo(userId: number): Promise<User | null> {
  // ...
}
```

**JS 原生**（需在 @param/@returns 标注类型）

```js
/**
 * 格式化日期为 yyyy-MM-dd
 * @param {Date|number|string} rawDate 原始日期
 * @param {string} [separator='-'] 分隔符，可选
 * @returns {string} 格式化后的日期字符串
 * @throws {Error} 传入非法日期时抛出异常
 */
function formatDate(rawDate, separator = '-') {
  // ...
}
```

> JS 可选参数：`@param {type} [name=default] desc`。

**箭头导出函数**（工具库常用）

```ts
/**
 * 扁平数组转树形结构
 * @param list 原始扁平数组
 * @param idKey 主键字段名
 * @param parentKey 父ID字段名
 * @returns 树形嵌套数组
 */
export const arrayToTree = (list: Item[], idKey: string, parentKey: string): TreeNode[] => {
  // ...
}
```

**泛型函数 TS**

```ts
/**
 * 数组去重（基于指定 key）
 * @template T
 * @param arr 目标数组
 * @param key 去重依据字段
 * @returns 去重后的新数组
 */
function uniqueByKey<T extends Record<string, any>>(arr: T[], key: keyof T): T[] {
  // ...
}
```

**类方法**（实例 / 静态 / 私有）

```ts
class UserService {
  /**
   * 修改用户密码
   * @param uid 用户ID
   * @param newPwd 新密码（已加密）
   * @throws {BusinessError} 用户不存在 / 权限不足
   */
  async updatePassword(uid: number, newPwd: string): Promise<boolean> {
    // ...
  }

  /**
   * 生成随机验证码
   * @internal 仅内部调用，对外不暴露
   */
  private static generateCode(): string {
    // ...
  }
}
```

**函数重载**

```ts
/**
 * 读取配置
 * @overload
 * @param key 配置键名
 * @returns 对应配置值
 *
 * @overload
 * @returns 全部配置对象
 */
function getConfig(key: string): string
function getConfig(): Record<string, any>
function getConfig(key?: string) {
  // ...
}
```

**废弃函数**

```ts
/**
 * 旧版登录接口
 * @deprecated 2.0 版本废弃，请使用 {@link loginByPassword}
 * @param account 账号
 * @param pwd 密码
 */
function oldLogin(account: string, pwd: string) {
  // ...
}
```

**多行描述**（复杂逻辑，首行摘要 + 空行 + 详述）

```ts
/**
 * 批量导入用户并校验
 *
 * 会做格式校验、账号唯一性校验；校验失败直接抛出聚合错误，
 * 不会部分入库，事务回滚。
 * @param rows 导入行数据
 * @param operatorId 操作人ID
 */
async function batchImportUser(rows: UserRow[], operatorId: number) {}
```

---

## 四、边界约定

### 4.1 什么时候不加注释

- 语义自明的简单函数：`isValid`、`getId`、`setName`。
- 组件内回调、`map/filter` 里的匿名箭头函数。
- 纯 setter / getter：`get name() { return this._name }`。

### 4.2 禁止写法

1. TS 重复写类型（冗余）

```ts
// 坏
/**
 * @param {number} userId 用户id
 * @returns {Promise<User|null>} 用户信息
 */
async function getUserInfo(userId: number): Promise<User | null> {}
```

2. 只写标签，没有自然语言描述。
3. 注释与代码逻辑不一致（改代码忘改注释）。
4. 把修改日志、业务需求原文贴进注释。
5. 文件头里写函数注释，函数注释写文件头内容——各司其职。

---

## 五、配套 ESLint 推荐配置（eslint-plugin-jsdoc）

```json
{
  "rules": {
    "jsdoc/require-description": "warn",
    "jsdoc/require-param-description": "warn",
    "jsdoc/require-returns-description": "warn",
    "jsdoc/no-types": "error"
  }
}
```

> `jsdoc/no-types`：TS 项目开启，禁止在 jsdoc 里写类型（交给 TS 类型注解）。

---

## 六、VSCode 代码片段（可选）

```json
{
  "jsdoc-file-header": {
    "prefix": "jsfile",
    "body": [
      "/**",
      " * @file $1",
      " * @description $2",
      " * @author $3",
      " * @date ${CURRENT_YEAR}-${CURRENT_MONTH}-${CURRENT_DATE}",
      " */"
    ]
  },
  "jsdoc-function": {
    "prefix": "jsfunc",
    "body": [
      "/**",
      " * $1",
      " * @param $2 $3",
      " * @returns $4",
      " */"
    ]
  }
}
```

---
