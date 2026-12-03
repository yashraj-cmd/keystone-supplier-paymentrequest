import { Link } from 'react-router';
import { ChevronLeft, ChevronRight, LogOut, Mail, Moon, ShieldCheck, Sun, UserRound, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { P, has } from '@/lib/access';
import { AccessManager } from './access-manager';

const labels = { [P.CREATE]: 'Submit payment requests', [P.READ_SELF]: 'View own requests', [P.READ_ALL]: 'View all requests', [P.PAY]: 'Record payments', [P.ACCESS_MANAGE]: 'Manage users and roles' };
const roleName = value => value.split('_').map(word => word[0]?.toUpperCase() + word.slice(1)).join(' ');
function Row({ to, Icon, children, hint, onClick, disabled }) {
  const contents = <><span className="profile-row-icon"><Icon size={18} /></span><strong>{children}</strong>{hint && <small>{hint}</small>}<ChevronRight size={17} /></>;
  return to ? <Link className="profile-menu-row" to={to}>{contents}</Link> : <button className="profile-menu-row" onClick={onClick} disabled={disabled}>{contents}</button>;
}
export function ProfileSection({ user, path, request, onSessionChanged, onAuthError, dark, onTheme, onLogout, busy }) {
  const canManage = has(user, P.ACCESS_MANAGE);
  const sub = path.split('/')[2] || '';
  if (sub === 'team' || sub === 'access') {
    return <section className="profile-admin-page"><Link className="profile-back" to="/profile"><ChevronLeft size={18} />Back to profile</Link><h1>{sub === 'team' ? 'Team admin' : 'Access control'}</h1>{canManage ? <AccessManager key={sub} resource={sub === 'team' ? 'users' : 'roles'} request={request} onSessionChanged={onSessionChanged} onAuthError={onAuthError} /> : <p className="feedback error" role="alert">You do not have admin access.</p>}</section>;
  }
  if (sub === 'details') return <section className="profile-page"><Link className="profile-back" to="/profile"><ChevronLeft size={18} />Back to profile</Link><h1>My details</h1><div className="profile-details"><dl><div><dt>Name</dt><dd>{user.name}</dd></div><div><dt>Email</dt><dd>{user.email}</dd></div><div><dt>Roles</dt><dd>{user.roles.map(roleName).join(', ')}</dd></div></dl><h2>Your permissions</h2><ul>{user.permissions.map(permission => <li key={permission}><ShieldCheck size={15} />{labels[permission] || permission}</li>)}</ul></div></section>;
  return <section className="profile-page"><div className="profile-heading"><span className="profile-large-avatar">{user.initials}</span><div><h1>{user.name}</h1><p>{user.email}</p><small>{user.roles.map(roleName).join(' · ')}</small></div></div><div className="profile-groups"><section><h2>You</h2><div className="profile-menu"><Row to="/profile/details" Icon={UserRound}>My details</Row><Row Icon={dark ? Moon : Sun} onClick={onTheme} hint={dark ? 'Dark' : 'Light'}>Appearance</Row></div></section>{canManage && <section><h2>Admin</h2><div className="profile-menu"><Row to="/profile/team" Icon={Users}>Team admin</Row><Row to="/profile/access" Icon={ShieldCheck}>Access control</Row></div></section>}</div><Button variant="ghost" className="profile-signout" aria-label="Sign out" disabled={busy} onClick={onLogout}><LogOut size={17} />Sign out</Button></section>;
}
