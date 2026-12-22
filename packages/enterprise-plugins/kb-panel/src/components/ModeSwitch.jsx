/**
 * @file 知识库面板 · 阅读 / 我的投稿分段
 * @desc 工具条左侧模式切换，不新开路由。
 * @author felix-he
 */
import { t } from '../locale.js';

/**
 * 阅读 / 我的投稿分段控件
 * @param {{ value: 'read'|'mine', onChange: (mode: 'read'|'mine') => void }} props
 * @returns {import('react').JSX.Element}
 */
function ModeSwitch({ value, onChange }) {
  return (
    <div className="kbp-seg" role="group" aria-label={t('modeAria')}>
      <button
        type="button"
        className="kbp-seg-btn"
        aria-pressed={value === 'read'}
        onClick={() => onChange('read')}
      >
        {t('modeRead')}
      </button>
      <button
        type="button"
        className="kbp-seg-btn"
        aria-pressed={value === 'mine'}
        onClick={() => onChange('mine')}
      >
        {t('modeMine')}
      </button>
    </div>
  );
}

export default ModeSwitch;
