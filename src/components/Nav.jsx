'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Home, List, LineChart, Wallet, PieChart, Settings, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useStore } from '@/lib/client/store';

// Four tabs is what the floating mobile bar fits, so they go to the four
// screens you actually open: Home and Ledger daily, Budgets and Insights
// weekly. Money is the odd one out — accounts, savings and holdings are things
// you set up and revisit occasionally, not check — so it moves to the header
// (MoneyLink) and stays a sidebar item on desktop, as Settings does. The + sits
// beside the bar as its own bubble (see .fab-cluster in globals.css).
// The third field is an extra class: Money and Settings are hidden on mobile.
const ITEMS = [
  ['dashboard', 'Home', Home],
  ['transactions', 'Ledger', List],
  ['budgets', 'Budgets', PieChart],
  ['insights', 'Insights', LineChart],
  ['money', 'Money', Wallet, 'desktop-only-item'],
  // On mobile Settings isn't a tab at all — it's reached via SettingsLink
  // beside each screen's heading instead (see globals.css).
  ['settings', 'Settings', Settings, 'settings-item'],
];

// Springy but settled — the highlight glides to the new tab rather than
// bouncing past it.
const PILL_SPRING = { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 };

export function Nav({ view, setView, collapsed, setCollapsed }) {
  const { syncState } = useStore();
  const syncText = syncState === 'online' ? 'Synced' : syncState === 'pending' ? 'Syncing' : 'Offline';
  // `view` follows the route, which only changes once the next screen has
  // loaded. The highlight follows the tap instead, so it starts sliding at
  // once rather than sitting still and then jumping late.
  const [tapped, setTapped] = useState(null);
  useEffect(() => { setTapped(null); }, [view]);
  const current = tapped ?? view;
  const go = (id) => { setTapped(id); setView(id); };

  // One highlight for the whole bar, animated to wherever the current tab
  // sits. A shared-layout (layoutId) version re-measured itself when the next
  // screen rendered and snapped to the end mid-glide whenever that screen was
  // already loaded; animating plain numbers can't be cut short that way.
  // Re-measured when the bar itself resizes too: the sidebar collapsing, or
  // a rotation.
  const navRef = useRef(null);
  const btnRefs = useRef({});
  const [box, setBox] = useState(null);
  useLayoutEffect(() => {
    const measure = () => {
      const b = btnRefs.current[current];
      // Money and Settings are hidden on a phone, so there's nothing to sit on.
      setBox(b && b.offsetWidth
        ? { x: b.offsetLeft, y: b.offsetTop, width: b.offsetWidth, height: b.offsetHeight, opacity: 1 }
        : (prev) => (prev ? { ...prev, opacity: 0 } : null));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(navRef.current);
    return () => ro.disconnect();
  }, [current]);

  return (
    <aside ref={navRef} className={`nav ${collapsed ? 'collapsed' : ''}`}>
      {box && <motion.span className="nav-pill" aria-hidden="true" initial={false} animate={box} transition={PILL_SPRING} />}
      <div className="nav-top">
        <button className="nav-brand" title="Go to dashboard" onClick={() => go('dashboard')}>
          <svg viewBox="0 0 48 48" width="24" height="24"><use href="/icon.svg#mark" /></svg>
          <span className="nav-text">RupeeFlow</span>
        </button>
        <button className="icon-btn nav-collapse" onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>

      {ITEMS.map(([id, label, Icon, extra]) => (
        <button key={id} ref={(el) => { btnRefs.current[id] = el; }}
          className={`nav-item ${extra || ''} ${current === id ? 'active' : ''}`}
          onClick={() => go(id)} title={label} aria-label={label}
          aria-current={view === id ? 'page' : undefined}>
          <Icon size={17} strokeWidth={1.9} />
          <span className="nav-text">{label}</span>
        </button>
      ))}

      <div className="nav-spacer" />
      <div className={`sync-dot ${syncState === 'online' ? 'online' : syncState === 'pending' ? 'pending' : ''}`}
        title={`Sync: ${syncText}`}>
        <span /><em className="nav-text">{syncText}</em>
      </div>
    </aside>
  );
}
