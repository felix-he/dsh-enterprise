/**
 * @file defineTool 本地实现
 * @desc 官方 @deepseek-ai/dsh-tools 的子集等价物。背景：dsh-tools 仅存在于桌面 app.asar 的
 *   dsh/node_modules 内，官方插件（dsh-tool-fs 等）从 asar 包内解析 peer；home 树物化的第三方
 *   插件解析锚在 home 目录，无法解析到该包（真机实证：MODULE_NOT_FOUND → cordis-plugin-loader
 *   Entry._init 捕获后插件静默跳过）。故按官方实现逐语义复刻 kb-tools 所用子集，使本插件零外部依赖。
 *   复刻范围（对照官方 lib/index.js，源码已从 app.asar 提取核对）：
 *   1. schema DSL → JSON Schema 编译（runSchemaCompiler 子集）：
 *      - 属性 map：属性定义内 required:true 提升为父节点 required 数组（保持定义顺序），
 *        注解键（description/title/default/examples）复制，其余键即类型词汇表
 *      - oneOf：{oneOf:[...], 注解}（不允许与 type 共存）
 *      - object：{type, properties?, additionalProperties: 显式 boolean, 注解}
 *      - array：{type, items?, 注解}
 *      - 标量：string/number/integer/boolean/null + enum/const + 注解
 *   2. parameters 包装：{type:'object', properties, required?}
 *   3. execute 前参数校验（checkValue 子集）：违规时抛 ToolArgsError 同构错误
 *   未复刻（kb-tools 未用）：presentationMeta / projectContent / finalizeContent /
 *   presentCall / presentResult / isConcurrencySafe / deferLoading / timeoutMs / json 类型节点。
 *   本插件工具对象为纯数据字面量，遇到上述可选钩子传入时按官方语义不可用——如后续需要再扩展。
 * @author felix-he
 */

// ── DSL 编译 ─────────────────────────────────────────────────────────────
const ANNOTATION_KEYS = ['description', 'title', 'default', 'examples'];

function isPlainRecord(value) {
  return (
    typeof value === 'object' && value !== null && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function authorError(message) {
  throw new Error(`[kb-tools defineTool] ${message}`);
}

function copyAnnotations(source, target) {
  for (const key of ANNOTATION_KEYS) {
    if (Object.hasOwn(source, key)) target[key] = source[key];
  }
}

function assertAuthorKeys(source, path, allowed) {
  for (const key of Object.keys(source)) {
    if (!allowed.includes(key)) authorError(`${path}.${key} is not supported by the value schema DSL`);
  }
}

// value 节点编译（allowRequired 仅属性定义场景为 true：属性级 required 在 compilePropertyMap 提升）
function compileValue(spec, path, allowRequired) {
  if (!isPlainRecord(spec)) authorError(`${path} must be a value schema object`);
  const authorKeys = [...ANNOTATION_KEYS, ...(allowRequired ? ['required'] : [])];
  if (Object.hasOwn(spec, 'oneOf')) {
    assertAuthorKeys(spec, path, [...authorKeys, 'oneOf', 'type']);
    if (Object.hasOwn(spec, 'type')) authorError(`${path} cannot declare both type and oneOf`);
    if (!Array.isArray(spec.oneOf) || spec.oneOf.length < 1) {
      authorError(`${path}.oneOf must be an array of value schemas`);
    }
    const node = { oneOf: spec.oneOf.map((branch, i) => compileValue(branch, `${path}.oneOf[${i}]`, false)) };
    copyAnnotations(spec, node);
    return node;
  }
  switch (spec.type) {
    case 'object': {
      assertAuthorKeys(spec, path, [...authorKeys, 'type', 'properties', 'additionalProperties']);
      if (!Object.hasOwn(spec, 'additionalProperties') || typeof spec.additionalProperties !== 'boolean') {
        authorError(`${path}.additionalProperties must be explicitly true or false`);
      }
      const node = { type: 'object' };
      copyAnnotations(spec, node);
      node.additionalProperties = spec.additionalProperties;
      if (Object.hasOwn(spec, 'properties')) {
        Object.assign(node, compilePropertyMap(spec.properties, `${path}.properties`));
      }
      return node;
    }
    case 'array': {
      assertAuthorKeys(spec, path, [...authorKeys, 'type', 'items']);
      const node = { type: 'array' };
      copyAnnotations(spec, node);
      if (Object.hasOwn(spec, 'items')) node.items = compileValue(spec.items, `${path}.items`, false);
      return node;
    }
    case 'string':
    case 'number':
    case 'integer':
    case 'boolean':
    case 'null': {
      assertAuthorKeys(spec, path, [...authorKeys, 'type', 'enum', 'const']);
      const node = { type: spec.type };
      copyAnnotations(spec, node);
      if (Object.hasOwn(spec, 'enum')) node.enum = Array.from(spec.enum);
      if (Object.hasOwn(spec, 'const')) node.const = spec.const;
      return node;
    }
    default:
      authorError(`${path}.type must be string/number/integer/boolean/null/array/object, or use oneOf`);
  }
}

// 属性 map 编译：required 从属性定义提升到父节点（官方 property-map 语义，保持定义顺序）
function compilePropertyMap(map, path) {
  if (!isPlainRecord(map)) authorError(`${path} must be an object of value schemas`);
  const properties = {};
  const required = [];
  for (const [key, def] of Object.entries(map)) {
    if (isPlainRecord(def) && def.required === true) required.push(key);
    else if (isPlainRecord(def) && Object.hasOwn(def, 'required')) {
      authorError(`${path}.${key}.required must be true when present`);
    }
    properties[key] = compileValue(def, `${path}.${key}`, true);
  }
  return required.length > 0 ? { properties, required } : { properties };
}

// ── 参数运行时校验（checkValue 子集，消息格式对齐官方）──────────────────
function diagnosticPath(path) {
  return path === '' ? 'value' : `"${path}"`;
}

function validateNode(schema, value, path) {
  if (Object.hasOwn(schema, 'oneOf')) {
    const matched = schema.oneOf.some((branch) => validateNode(branch, value, path).length === 0);
    return matched ? [] : [`${diagnosticPath(path)} must match exactly one allowed schema branch`];
  }
  switch (schema.type) {
    case 'object': {
      if (!isPlainRecord(value)) return [`${diagnosticPath(path)} must be an object`];
      const violations = [];
      for (const key of schema.required ?? []) {
        if (!Object.hasOwn(value, key) || value[key] === undefined) {
          violations.push(`missing required property "${path ? `${path}.${key}` : key}"`);
        }
      }
      const properties = schema.properties ?? {};
      for (const [key, child] of Object.entries(properties)) {
        if (!Object.hasOwn(value, key) || value[key] === undefined) continue;
        violations.push(...validateNode(child, value[key], path ? `${path}.${key}` : key));
      }
      if (schema.additionalProperties === false) {
        for (const key of Object.keys(value)) {
          if (!Object.hasOwn(properties, key)) {
            violations.push(`"${path ? `${path}.${key}` : key}" is not a declared property (additionalProperties: false)`);
          }
        }
      }
      return violations;
    }
    case 'array':
      if (!Array.isArray(value)) return [`${diagnosticPath(path)} must be an array`];
      return value.flatMap((entry, i) => validateNode(schema.items, entry, `${path}[${i}]`));
    case 'string':
      if (typeof value !== 'string') return [`${diagnosticPath(path)} must be a string`];
      break;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return [`${diagnosticPath(path)} must be a number`];
      break;
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) return [`${diagnosticPath(path)} must be an integer`];
      break;
    case 'boolean':
      if (typeof value !== 'boolean') return [`${diagnosticPath(path)} must be a boolean`];
      break;
    case 'null':
      if (value !== null) return [`${diagnosticPath(path)} must be null`];
      break;
    default:
      return [`${diagnosticPath(path)} has unsupported schema type`];
  }
  if (Object.hasOwn(schema, 'enum') && !schema.enum.some((e) => e === value)) {
    return [`${diagnosticPath(path)} must be one of the allowed values`];
  }
  if (Object.hasOwn(schema, 'const') && schema.const !== value) {
    return [`${diagnosticPath(path)} must equal the declared constant`];
  }
  return [];
}

// ── defineTool（产物形态对齐官方：register 消费 name/description/parameters/
//    output.schema/output.render/execute）─────────────────────────────────
function defineTool(options) {
  const parameters = { type: 'object', ...compilePropertyMap(options.parameters ?? {}, 'parameters') };
  const outputSchema = compileValue(options.output.schema, 'schema');
  const userExecute = options.execute;
  const userRender = options.output.render;
  return {
    name: options.name,
    description: options.description,
    parameters,
    output: {
      schema: outputSchema,
      render(args, value) {
        return userRender(args, value);
      },
    },
    async execute(args, exec) {
      const violations = validateNode(parameters, args ?? {}, '');
      if (violations.length > 0) {
        // 官方抛 ToolArgsError（INVALID_ARGS）；宿主统一捕获工具异常，此处同构消息
        const err = new Error(`invalid arguments: ${violations.join('; ')}`);
        err.name = 'ToolArgsError';
        throw err;
      }
      return userExecute(args ?? {}, exec);
    },
  };
}

export { defineTool };
