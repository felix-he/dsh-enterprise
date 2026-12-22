// KB 面板 · vault 切换器（轻件手写，选型 D 附带结论）：listVaults 快照范围内切换
// chrome 文案经 t() 双语（宿主 locale 服务）；vault 名与计数数据原文直呈
import { t } from '../locale.js';

export default function VaultSwitcher({ vaults, value, onChange }) {
  return (
    <select
      className="kbp-vault"
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
      aria-label={t('vaultAria')}
      disabled={vaults.length === 0}
    >
      {vaults.length === 0 ? <option value="">{t('vaultNone')}</option> : null}
      {vaults.map((v) => (
        <option key={v.vaultId} value={v.vaultId}>
          {v.displayName || v.vaultId}
          {typeof v.docCount === 'number' ? t('vaultDocCount', { count: v.docCount }) : ''}
        </option>
      ))}
    </select>
  );
}
