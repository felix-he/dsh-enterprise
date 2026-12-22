// KB 面板 · 自研递归文件树（选型结论：70 节点无需虚拟化，零第三方依赖）
// 受控组件：折叠态（expanded: Set<dirPath>）与选中态（selectedPath）由 Panel 持有（仅内存不落盘）
function TreeRow({ node, depth, expanded, selectedPath, onToggle, onSelect }) {
  const pad = { paddingLeft: `${8 + depth * 14}px` };
  if (node.type === 'dir') {
    const open = expanded.has(node.path);
    return (
      <div className="kbp-row kbp-dir" style={pad} onClick={() => onToggle(node.path)}>
        <span className="kbp-caret" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <span className="kbp-name">{node.name}</span>
      </div>
    );
  }
  const selected = node.path === selectedPath;
  return (
    <div
      className={`kbp-row kbp-file${selected ? ' selected' : ''}`}
      style={pad}
      role="button"
      tabIndex={0}
      onClick={() => onSelect(node.path)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(node.path);
        }
      }}
    >
      <span className="kbp-caret" aria-hidden="true" />
      <span className="kbp-name">{node.title || node.name}</span>
    </div>
  );
}

function TreeNodes({ nodes, depth, expanded, selectedPath, onToggle, onSelect }) {
  return nodes.map((node) => (
    <div key={node.path}>
      <TreeRow
        node={node}
        depth={depth}
        expanded={expanded}
        selectedPath={selectedPath}
        onToggle={onToggle}
        onSelect={onSelect}
      />
      {node.type === 'dir' && expanded.has(node.path) && Array.isArray(node.children) && node.children.length > 0 ? (
        <TreeNodes
          nodes={node.children}
          depth={depth + 1}
          expanded={expanded}
          selectedPath={selectedPath}
          onToggle={onToggle}
          onSelect={onSelect}
        />
      ) : null}
    </div>
  ));
}

export default function Tree({ nodes, expanded, selectedPath, onToggle, onSelect }) {
  if (!Array.isArray(nodes) || nodes.length === 0) return null;
  return (
    <div className="kbp-tree" role="tree">
      <TreeNodes
        nodes={nodes}
        depth={0}
        expanded={expanded}
        selectedPath={selectedPath}
        onToggle={onToggle}
        onSelect={onSelect}
      />
    </div>
  );
}
