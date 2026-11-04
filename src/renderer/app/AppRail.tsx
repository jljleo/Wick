import { ChartNoAxesColumnIncreasing, Home, LayoutGrid, Settings2, Users } from 'lucide-react';
import { useShell, type Page } from '../stores/shell.ts';

const items: Array<{ page: Page; label: string; icon: typeof Home }> = [
  { page: 'home', label: '首页', icon: Home },
  { page: 'tasks', label: '任务', icon: LayoutGrid },
  { page: 'agents', label: 'Agent', icon: Users },
  { page: 'usage', label: '用量', icon: ChartNoAxesColumnIncreasing },
];

export function AppRail() {
  const page = useShell(state => state.page);
  const setPage = useShell(state => state.setPage);
  const openSettings = useShell(state => state.openSettings);

  return (
    <aside className="rail">
      <button className="brand" aria-label="GoalLead 首页" onClick={() => setPage('home')}>GoalLead</button>
      <nav aria-label="主导航">
        {items.map(item => (
          <button key={item.page} data-page={item.page} aria-current={page === item.page ? 'page' : undefined} onClick={() => setPage(item.page)}>
            <item.icon aria-hidden="true" />{item.label}
          </button>
        ))}
      </nav>
      <div className="rail-bottom">
        <button id="open-settings" className="settings-button" aria-label="设置" aria-haspopup="dialog" aria-controls="settings-dialog" onClick={() => openSettings('general')}>
          <Settings2 aria-hidden="true" />设置
        </button>
      </div>
    </aside>
  );
}
