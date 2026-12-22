/**
 * @file 控制台入口
 * @desc 创建 React 根节点并挂载 App；样式唯一入口为 styles/globals.css
 * @author TraeCode
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from '@/App';
import '@/styles/globals.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
