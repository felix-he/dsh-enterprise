/**
 * @file 企业品牌插件 · client 半
 * @desc 官方 ui-brand-official 同构形态，手写无构建产物。官方品牌已在 trim 面禁用
 *   （trim:v5 ui-brand-official: disable），本插件为唯一品牌来源。占位资产：自绘 SVG 标 +
 *   文本字标，正式 VI 定稿后仅需替换两个组件实现
 * @author felix-he
 */
window.__ModuleLoader__.load({
  id: '@local/ui-brand',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
    var react = require('react');

    // 占位品牌标：圆角方 + 「企」字；接收 size，与官方 FishLogo 插槽入参对齐
    function EnterpriseBrandMark(props) {
      var size = (props && props.size) || 24;
      return react.createElement(
        'svg',
        { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
        react.createElement('rect', { x: 1, y: 1, width: 22, height: 22, rx: 6, fill: '#4D6BFE' }),
        react.createElement(
          'text',
          {
            x: 12,
            y: 16.5,
            textAnchor: 'middle',
            fontSize: 12,
            fontWeight: 700,
            fill: '#ffffff',
            fontFamily: 'system-ui, -apple-system, sans-serif',
          },
          '企',
        ),
      );
    }

    // 占位字标：侧栏品牌名（官方 BrandWordmark 替代）
    function EnterpriseBrandName() {
      return react.createElement(
        'span',
        { style: { fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', userSelect: 'none' } },
        '智能体工作台',
      );
    }

    var inject = ['slots'];
    function apply(ctx) {
      // 官方同构的惰性级联注册：mark 位挂级联入口，name 位的 generator 中注册侧栏两插槽
      // 注意：register 必须全部在该槽位已声明后执行——iterable effect 具有事务性，
      // 任一 yield 抛错会导致已生效的注册整体回滚（级联内不得混入未声明槽位）
      ctx.slots.inject('sidebar.brand.mark', () =>
        ctx.slots.inject('sidebar.brand.name', function* () {
          yield ctx.slots.register({ name: 'sidebar.brand.mark' }, EnterpriseBrandMark);
          yield ctx.slots.register({ name: 'sidebar.brand.name' }, EnterpriseBrandName);
        }),
      );
      // hero 位由 conversation 条目声明（时序晚于 sidebar），必须独立挂声明等待式 inject：
      // 槽位声明就绪后再注册，避免级联 generator 中途抛错触发事务回滚
      ctx.slots.inject('conversation.hero.brand.mark', () =>
        ctx.slots.register({ name: 'conversation.hero.brand.mark' }, EnterpriseBrandMark),
      );
    }
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  },
});
