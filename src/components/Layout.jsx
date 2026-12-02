import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, Utensils, ShoppingBag, ClipboardList, QrCode, LayoutDashboard } from 'lucide-react';
import { useCart } from '../hooks/useCart.jsx';
import { tableLabel } from '../utils/table';
import '../styles/admin-entry.css';
export function CustomerLayout({ children, table }) {
  const loc = useLocation(); const { count } = useCart(); const tableDisplay = tableLabel(table);
  const links = [{to:'/',label:'Home',Icon:Home},{to:'/menu',label:'Menu',Icon:Utensils},{to:'/cart',label:'Cart',Icon:ShoppingBag},{to:'/orders',label:'Orders',Icon:ClipboardList}];
  return <div className="customer-shell"><header className="topbar"><Link to="/" className="brand"><span className="brand-mark">S</span><span>smart<span className="orange">dine</span></span></Link><div className="topbar-actions"><span className="table-pill"><QrCode size={15}/> Table {tableDisplay}</span><Link to="/admin" className="admin-login-link"><LayoutDashboard size={15}/><span>Admin dashboard</span></Link></div></header><main className="customer-main">{children}</main><nav className="bottom-nav">{links.map(({to,label,Icon})=><Link key={to} className={loc.pathname===to?'active':''} to={to}><span className="nav-icon"><Icon size={20}/>{label==='Cart'&&count>0&&<i>{count}</i>}</span><small>{label}</small></Link>)}</nav></div>;
}
export function AdminLayout({ children, active, onLogout }) { return <div className="admin-shell"><aside className="sidebar"><Link to="/admin" className="brand"><span className="brand-mark">S</span> smart<span className="orange">dine</span></Link><p className="side-caption">WORKSPACE</p>{[['Dashboard','/admin'],['Food Management','/admin/food'],['Categories','/admin/categories'],['Tables & QR','/admin/tables'],['Orders','/admin/orders']].map(([n,p])=><Link key={p} to={p} className={active===n?'side-link selected':'side-link'}>{n}</Link>)}<button type="button" className="side-link logout" onClick={onLogout}>Sign out</button></aside><main className="admin-content">{children}</main></div>; }
