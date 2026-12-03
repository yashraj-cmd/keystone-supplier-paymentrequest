import { NavLink } from 'react-router';
import { LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { Bell, FileText, LayoutGrid, Moon, Plus, Sun, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function PortalShell({ user, requestCount, unread, canCreate, busy, dark, onTheme, onNew, onNotifications, notificationsOpen, children }) {
  const reduced = useReducedMotion();
  const transition = { duration: reduced ? 0 : 0.35, ease: [0.22, 1, 0.36, 1] };
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(now));
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const date = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(now);
  const links = [{ to: '/', label: 'Dashboard', Icon: LayoutGrid, end: true }, { to: '/payment-requests', label: 'Payment requests', Icon: FileText, count: requestCount, end: true }];
  const mobileLinks = [...links, { to: '/profile', label: 'You', Icon: UserRound, end: false }];
  return <div className="portal-workspace workspace">
    <aside className="portal-rail"><LayoutGroup id="supplier-desktop-navigation"><nav aria-label="Sidebar">{links.map(({ to, label, Icon, count, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => `portal-rail-link${isActive ? ' active' : ''}`}>{({ isActive }) => <>{isActive && <motion.span className="portal-rail-indicator" layoutId="supplier-active-page" initial={false} transition={transition} aria-hidden="true" />}<Icon size={18} /><span>{label}</span>{count > 0 && <small>{count}</small>}</>}</NavLink>)}</nav></LayoutGroup>
      <div className="portal-rail-bottom"><NavLink to="/profile" className="portal-profile" aria-label="Open profile and settings"><span className="portal-profile-avatar">{user.initials}</span><div><strong>{user.name}</strong><span>{user.roles.join(' · ').replaceAll('_', ' ')}</span></div><UserRound size={18} /></NavLink></div>
    </aside>
    <div className="portal-body"><header className="portal-header"><div className="portal-greeting"><span>{date}</span><h2>{greeting}, <em>{user.name.split(' ')[0]}</em></h2></div><NavLink className="portal-mobile-brand" to="/" aria-label="Go to Dashboard"><span>li</span><strong>liwip <small>Axis</small></strong></NavLink><div className="portal-header-actions">{canCreate && <Button className="primary-button portal-header-create hidden md:inline-flex" disabled={busy} onClick={onNew}><Plus size={18} />New payment request</Button>}<Button className="hidden md:inline-flex" variant="ghost" size="icon" aria-label={dark ? 'Use light theme' : 'Use dark theme'} onClick={onTheme}>{dark ? <Sun /> : <Moon />}</Button><Button className="notification-trigger" variant="ghost" size="icon" aria-label={`Notifications, ${unread} unread`} aria-expanded={notificationsOpen} onClick={onNotifications}><Bell />{unread > 0 && <span>{unread}</span>}</Button><NavLink to="/profile" className="portal-account-button md:hidden" aria-label="Open profile and settings">{user.initials}</NavLink></div></header>{children}</div>
    <div className="portal-mobile-navigation"><div className="portal-mobile-dock"><LayoutGroup id="supplier-mobile-navigation"><nav aria-label="Mobile navigation">{mobileLinks.map(({ to, label, Icon, end }) => <NavLink key={to} end={end} to={to}>{({ isActive }) => <>{isActive && <motion.span className="portal-mobile-indicator" layoutId="supplier-mobile-page" initial={false} transition={transition} aria-hidden="true" />}<Icon size={18} /><span>{label}</span></>}</NavLink>)}</nav></LayoutGroup>{canCreate && <button className="portal-mobile-add" aria-label="New payment request" disabled={busy} onClick={onNew}><Plus size={26} /></button>}</div></div>
  </div>;
}
