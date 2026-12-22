/* global setTimeout, clearTimeout */
// KB 面板 · 搜索框（轻件手写）：输入防抖 300ms 触发，回车立即触发
// 非受控（内部 state）；Panel 以 key={vaultId} 挂载实现切 vault 时重置
import { useEffect, useRef, useState } from 'react';
import { t } from '../locale.js';

const DEBOUNCE_MS = 300;

export default function SearchBox({ onSearch }) {
  const [q, setQ] = useState('');
  const timer = useRef(null);
  const lastFired = useRef('');

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const fire = (value) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (lastFired.current === value) return;
    lastFired.current = value;
    onSearch(value);
  };

  const handleInput = (e) => {
    const value = e.target.value;
    setQ(value);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => fire(value), DEBOUNCE_MS);
  };

  return (
    <input
      className="kbp-search"
      type="search"
      placeholder={t('searchPlaceholder')}
      value={q}
      onChange={handleInput}
      onKeyDown={(e) => {
        if (e.key === 'Enter') fire(q);
      }}
      aria-label={t('searchAria')}
    />
  );
}
