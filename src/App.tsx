import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Crown, LayoutDashboard, BookOpen, Calendar, BedDouble, Users, Sparkles,
  UtensilsCrossed, Package, ShoppingCart, CreditCard, UserCheck, Wrench,
  BarChart3, Settings, Search, Bell, Sun, Moon, Droplets, Cpu, Plus, Menu, X, ChevronsLeft,
  Clock, LogOut, Building2, ChevronDown, Shield, Terminal, UserPlus,
  Briefcase, Sparkles as SparklesIcon, ShieldCheck, Megaphone, FileCheck,
  User as UserIcon, AlertTriangle, ChevronRight
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ToastProvider, useToast } from './context/ToastContext.tsx';
import { api, formatINR, getActiveHotelId, setActiveHotelId } from './api/client.ts';
import { syncSnapshotToIndexedDb } from './db/indexedDb.ts';
import { publishRtdbPresence, subscribeRtdbRoomStatus } from './lib/firebaseClient.ts';
import type { ModuleKey, NotificationItem } from './types/pms.ts';
import {
  ALL_FEATURE_PAGES,
  SUPER_ADMIN_FEATURE_PAGES,
  DEVELOPER_FEATURE_PAGES,
} from './config/featureCatalog.ts';
import { LoginScreen } from './components/LoginScreen.tsx';
import { QuickModals, type QuickModalType } from './components/QuickModals.tsx';
import { FolioInvoiceModal } from './components/FolioInvoiceModal.tsx';
import { ShiftHandoverModal } from './components/ShiftHandoverModal.tsx';

import { FeatureWorkspacePage } from './pages/FeatureWorkspacePage.tsx';
import { ProfilePage } from './pages/ProfilePage.tsx';

import { SuperAdminPage } from './pages/SuperAdminPage.tsx';
import { SuperAdminOpsPage } from './pages/SuperAdminOpsPage.tsx';
import { DeveloperPage } from './pages/DeveloperPage.tsx';
import { DeveloperOpsPage } from './pages/DeveloperOpsPage.tsx';
import { TeamPage } from './pages/TeamPage.tsx';
import { DashboardPage, type DashboardSummary } from './pages/DashboardPage.tsx';
import { FrontDeskPage } from './pages/FrontDeskPage.tsx';
import { ReservationsPage } from './pages/ReservationsPage.tsx';
import { RoomsPage } from './pages/RoomsPage.tsx';
import { GuestsPage } from './pages/GuestsPage.tsx';
import { HousekeepingPage } from './pages/HousekeepingPage.tsx';
import { RestaurantPage } from './pages/RestaurantPage.tsx';
import { InventoryPage } from './pages/InventoryPage.tsx';
import { PurchasesPage } from './pages/PurchasesPage.tsx';
import { FinancePage } from './pages/FinancePage.tsx';
import { StaffPage } from './pages/StaffPage.tsx';
import { MaintenancePage } from './pages/MaintenancePage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { EngineHubPage } from './pages/EngineHubPage.tsx';
import { OwnerOverviewPage } from './pages/OwnerOverviewPage.tsx';
import { OwnerHospitalityPage } from './pages/OwnerHospitalityPage.tsx';
import { OwnerWorkforcePage } from './pages/OwnerWorkforcePage.tsx';
import { OwnerGrowthPage } from './pages/OwnerGrowthPage.tsx';
import { OwnerGovernancePage } from './pages/OwnerGovernancePage.tsx';

interface NavDef {
  key: ModuleKey;
  label: string;
  section: 'platform' | 'owner' | 'main' | 'ops';
  icon: React.ReactNode;
}

const NAV_ITEMS: NavDef[] = [
  { key: 'superadmin', label: 'Super Admin Panel', section: 'platform', icon: <Shield size={18} /> },
  { key: 'superadmin-ops', label: 'Platform Operations', section: 'platform', icon: <Megaphone size={18} /> },
  { key: 'developer', label: 'Developer & Security', section: 'platform', icon: <Terminal size={18} /> },
  { key: 'developer-ops', label: 'DevOps & Observability', section: 'platform', icon: <Cpu size={18} /> },
  { key: 'owner-overview', label: 'Owner Command Center', section: 'owner', icon: <Briefcase size={18} /> },
  { key: 'owner-hospitality', label: 'Hostel, Rates & Events', section: 'owner', icon: <SparklesIcon size={18} /> },
  { key: 'owner-workforce', label: 'Workforce & Payroll', section: 'owner', icon: <ShieldCheck size={18} /> },
  { key: 'owner-growth', label: 'Offers, Reviews & Site', section: 'owner', icon: <Megaphone size={18} /> },
  { key: 'owner-governance', label: 'Compliance & Backups', section: 'owner', icon: <FileCheck size={18} /> },
  { key: 'dashboard', label: 'Dashboard', section: 'main', icon: <LayoutDashboard size={18} /> },
  { key: 'frontdesk', label: 'Front Desk', section: 'main', icon: <BookOpen size={18} /> },
  { key: 'reservations', label: 'Reservations', section: 'main', icon: <Calendar size={18} /> },
  { key: 'rooms', label: 'Room Management', section: 'main', icon: <BedDouble size={18} /> },
  { key: 'guests', label: 'Guest Management', section: 'main', icon: <Users size={18} /> },
  { key: 'housekeeping', label: 'Housekeeping', section: 'main', icon: <Sparkles size={18} /> },
  { key: 'restaurant', label: 'Restaurant & KOT', section: 'ops', icon: <UtensilsCrossed size={18} /> },
  { key: 'inventory', label: 'Inventory', section: 'ops', icon: <Package size={18} /> },
  { key: 'purchases', label: 'Purchase Mgmt', section: 'ops', icon: <ShoppingCart size={18} /> },
  { key: 'finance', label: 'Expenses & Finance', section: 'ops', icon: <CreditCard size={18} /> },
  { key: 'staff', label: 'Staff Management', section: 'ops', icon: <UserCheck size={18} /> },
  { key: 'team', label: 'Team & Roles', section: 'ops', icon: <UserPlus size={18} /> },
  { key: 'maintenance', label: 'Maintenance', section: 'ops', icon: <Wrench size={18} /> },
  { key: 'reports', label: 'Reports & Analytics', section: 'ops', icon: <BarChart3 size={18} /> },
  { key: 'engines', label: 'Polyglot Engine Hub', section: 'ops', icon: <Cpu size={18} /> },
  { key: 'settings', label: 'Settings', section: 'ops', icon: <Settings size={18} /> },
];

interface SearchResults {
  rooms: Array<{ number: string; type: string; status: string; tariff: number }>;
  reservations: Array<{ id: string; guest_name: string; room_number: string; status: string }>;
  guests: Array<{ id: number; full_name: string; phone: string; loyalty_tier: string }>;
}

function PmsShell() {
  const { user, loading, logout, hasAccess, hasPlatformPerm, subscriptionAlert, activeShift, permissions } = useAuth();
  const { showToast } = useToast();

  const [currentModule, setCurrentModule] = useState<ModuleKey>('dashboard');
  const [activeFeatureSlug, setActiveFeatureSlug] = useState<string | null>(null);
  const [navFilter, setNavFilter] = useState('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'liquid' | 'light' | 'dark'>(() => {
    try {
      return (localStorage.getItem('grand_royale_theme') as 'liquid' | 'light' | 'dark') || 'liquid';
    } catch {
      return 'liquid';
    }
  });

  const [dashData, setDashData] = useState<(DashboardSummary & { hotelName?: string | null }) | null>(null);
  const [dashLoading, setDashLoading] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const [activeModal, setActiveModal] = useState<QuickModalType>(null);
  const [folioResId, setFolioResId] = useState<string | null>(null);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);

  const [clockStr, setClockStr] = useState('');
  const [dateStr, setDateStr] = useState('');

  const [searchQ, setSearchQ] = useState('');
  const [searchRes, setSearchRes] = useState<SearchResults | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [ownedProperties, setOwnedProperties] = useState<Array<{ id: string; hotel_name: string; total_rooms?: number }>>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>(() => getActiveHotelId());

  const loadOwnedProperties = useCallback(async () => {
    if (!user || user.role !== 'owner') {
      setOwnedProperties([]);
      return;
    }
    try {
      const res = await api<{ properties: Array<{ id: string; hotel_name: string; total_rooms?: number }> }>('/api/owner/properties');
      setOwnedProperties(res.properties || []);
      if (res.properties.length > 0 && !res.properties.some(p => p.id === getActiveHotelId())) {
        const defaultId = user.hotel_id || res.properties[0].id;
        setActiveHotelId(defaultId);
        setSelectedPropertyId(defaultId);
      }
    } catch { /* ignore */ }
  }, [user]);

  useEffect(() => {
    loadOwnedProperties();
  }, [loadOwnedProperties]);

  useEffect(() => {
    if (!user) {
      setDashData(null);
      setNotifications([]);
      setCurrentModule('dashboard');
      setActiveFeatureSlug(null);
      return;
    }
    if (permissions.length > 0 && !permissions.includes(currentModule)) {
      setCurrentModule(permissions[0]);
    }
    // Auto-select the first permitted separate feature page when entering SA or Developer portals
    if (!activeFeatureSlug && currentModule !== 'profile') {
      if (user.role === 'super_admin' || user.role === 'admin' || user.role === 'platform_team') {
        const firstSa = SUPER_ADMIN_FEATURE_PAGES.find(f => hasPlatformPerm(f.permKey, 'view'));
        if (firstSa) setActiveFeatureSlug(firstSa.slug);
      } else if (user.role === 'developer') {
        const firstDev = DEVELOPER_FEATURE_PAGES.find(f => hasPlatformPerm(f.permKey, 'view'));
        if (firstDev) setActiveFeatureSlug(firstDev.slug);
      }
    }
  }, [user, permissions, currentModule, activeFeatureSlug, hasPlatformPerm]);

  useEffect(() => {
    if (!user) {
      document.title = 'Royal Management — Cloud Hotel PMS & Multi-Property Hospitality SaaS';
      return;
    }
    const navMatch = NAV_ITEMS.find(n => n.key === currentModule)?.label || 'Dashboard';
    const propTitle = user.hotel_name || 'Royal Management';
    document.title = `${navMatch} — ${propTitle}`;
  }, [user, currentModule]);

  useEffect(() => {
    document.body.classList.toggle('theme-liquid', theme === 'liquid');
    document.body.classList.toggle('theme-dark', theme === 'dark');
    document.body.classList.toggle('theme-light', theme === 'light');
    try {
      localStorage.setItem('grand_royale_theme', theme);
    } catch { /* ignore */ }
  }, [theme]);

  useEffect(() => {
    const tick = () => {
      const now = new Date();
      setClockStr(now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }));
      setDateStr(now.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }));
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setUserMenuOpen(false);
        setSearchRes(null);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const loadDashboard = useCallback(async (range = '7d') => {
    if (!user || !user.hotel_id) return;
    setDashLoading(true);
    try {
      const data = await api<DashboardSummary & { notifications: NotificationItem[]; hotelName?: string | null }>(
        `/api/dashboard/summary?range=${range}`
      );
      setDashData(data);
      setNotifications(data.notifications || []);
      syncSnapshotToIndexedDb({
        rooms: data.rooms,
        reservations: [...data.arrivals, ...data.departures],
        transactions: data.transactions,
      }).catch(() => {});
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'An internal error occurred.', 'danger');
    } finally {
      setDashLoading(false);
    }
  }, [user, showToast]);

  useEffect(() => {
    if (user?.hotel_id) {
      loadDashboard();
      if (user.firebase_uid) {
        publishRtdbPresence(user.hotel_id, user.firebase_uid, user.role);
      }
      return subscribeRtdbRoomStatus(user.hotel_id, () => {
        loadDashboard();
      });
    }
  }, [user, loadDashboard]);

  useEffect(() => {
    if (!searchQ.trim() || !user || !user.hotel_id) {
      setSearchRes(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api<SearchResults>(`/api/dashboard/search?q=${encodeURIComponent(searchQ.trim())}`);
        setSearchRes(res);
      } catch {
        setSearchRes(null);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQ, user]);

  if (loading) {
    return (
      <div className="login-backdrop" style={{ color: '#fff', fontFamily: 'var(--font-serif)', fontSize: '1.15rem' }}>
        Loading Portal...
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  const navigate = (mod: ModuleKey) => {
    if (!hasAccess(mod) && mod !== 'profile') {
      showToast('Access restricted for your role.', 'danger');
      return;
    }
    setActiveFeatureSlug(null);
    setCurrentModule(mod);
    setMobileMenuOpen(false);
  };

  const navigateFeature = (slug: string) => {
    if (currentModule === 'profile') {
      setCurrentModule(permissions.find(p => p !== 'profile') || 'superadmin');
    }
    setActiveFeatureSlug(slug);
    setMobileMenuOpen(false);
  };

  const handleHamburgerClick = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 960) {
      setMobileMenuOpen(true);
    } else {
      setSidebarCollapsed(false);
    }
  };

  const permittedSaFeatures = SUPER_ADMIN_FEATURE_PAGES.filter(
    f => (user.role === 'super_admin' || user.role === 'admin' || user.role === 'platform_team') && hasPlatformPerm(f.permKey, 'view')
  ).filter(f => !navFilter.trim() || f.title.toLowerCase().includes(navFilter.toLowerCase()));

  const permittedDevFeatures = DEVELOPER_FEATURE_PAGES.filter(
    f =>
      (user.role === 'developer' || user.role === 'admin' || user.role === 'platform_team') &&
      hasPlatformPerm(f.permKey, 'view')
  ).filter(f => !navFilter.trim() || f.title.toLowerCase().includes(navFilter.toLowerCase()));

  const activeFeaturePage = activeFeatureSlug
    ? ALL_FEATURE_PAGES.find(f => f.slug === activeFeatureSlug && hasPlatformPerm(f.permKey, 'view')) || null
    : null;

  const unreadNotifs = notifications.filter(n => !n.is_read).length;

  const markAllRead = async () => {
    await api('/api/dashboard/notifications/read-all', { method: 'POST' });
    setNotifications(prev => prev.map(n => ({ ...n, is_read: 1 })));
  };

  const markOneRead = async (id: number) => {
    await api(`/api/dashboard/notifications/${id}/read`, { method: 'PATCH' });
    setNotifications(prev => prev.map(n => (n.id === id ? { ...n, is_read: 1 } : n)));
  };

  const expectedArrivalsCount = dashData?.arrivals.filter(a => a.status === 'Confirmed').length || 0;
  const dirtyCount = dashData?.kpis.dirtyCount || 0;
  const openMaintCount = dashData?.kpis.openMaintenance || 0;

  const selectedPropObj = ownedProperties.find(p => p.id === selectedPropertyId);
  const activeHotelTitle =
    selectedPropObj?.hotel_name ||
    user.hotel_name ||
    dashData?.hotelName ||
    (user.role === 'super_admin'
      ? 'SaaS Master Console'
      : user.role === 'admin' || user.role === 'platform_team'
        ? 'Platform Admin Console'
        : 'Developer Console');
  const currentNavLabel =
    currentModule === 'profile'
      ? 'My Profile'
      : activeFeaturePage?.title ||
        NAV_ITEMS.find(n => n.key === currentModule)?.label ||
        'Dashboard';

  return (
    <div className="app-container">
      {theme === 'liquid' && (
        <div className="liquid-ambient-layer" aria-hidden="true">
          <div className="liquid-orb orb-gold" />
          <div className="liquid-orb orb-cyan" />
          <div className="liquid-orb orb-violet" />
        </div>
      )}

      {/* Sidebar */}
      <aside className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''} ${mobileMenuOpen ? 'mobile-open' : ''}`}>
        <div className="sidebar-header">
          <div className="brand-wrapper">
            <div className="brand-logo"><Crown size={20} /></div>
            <div className="brand-info">
              <h1 className="brand-title">{activeHotelTitle}</h1>
              <span className="brand-badge">{user.role_label}</span>
            </div>
          </div>
          <button className="sidebar-collapse-btn" onClick={() => setSidebarCollapsed(true)} title="Close Sidebar Menu" aria-label="Close Sidebar Menu">
            <ChevronsLeft size={14} />
          </button>
          <button className="mobile-drawer-close" onClick={() => setMobileMenuOpen(false)} aria-label="Close Navigation">
            <X size={18} />
          </button>
        </div>

        <div className="property-selector-wrap">
          <label className="nav-section-label">Active Portal</label>
          {user.role === 'owner' && ownedProperties.length > 1 ? (
            <select
              className="form-select"
              style={{ width: '100%', background: 'var(--sidebar-surface)', color: 'var(--sidebar-text-bright)', borderColor: 'var(--sidebar-border)' }}
              value={selectedPropertyId || user.hotel_id || ''}
              onChange={e => {
                setActiveHotelId(e.target.value);
                setSelectedPropertyId(e.target.value);
                loadDashboard();
              }}
            >
              {ownedProperties.map(p => (
                <option key={p.id} value={p.id}>{p.hotel_name}</option>
              ))}
            </select>
          ) : (
            <div className="property-select-custom">
              <div className="prop-icon"><Building2 size={18} /></div>
              <div className="prop-text">
                <span className="prop-name">{activeHotelTitle}</span>
                <span className="prop-sub">{user.hotel_id ? `${dashData?.kpis.totalRooms ?? 0} Keys` : 'Platform Control'}</span>
              </div>
              <ChevronDown size={14} className="chevron-icon" />
            </div>
          )}
        </div>

        <nav className="sidebar-nav" aria-label="Primary Navigation">
          {(permittedSaFeatures.length > 0 || permittedDevFeatures.length > 0) && (
            <div className="sidebar-search-wrap">
              <input
                type="text"
                className="sidebar-search-input"
                placeholder="Search feature pages..."
                value={navFilter}
                onChange={e => setNavFilter(e.target.value)}
              />
            </div>
          )}

          {/* Universal My Profile section across ALL roles */}
          <div className="nav-section-label">Account</div>
          <ul className="nav-list">
            <li className="nav-item">
              <a
                href="#profile"
                className={`nav-link ${!activeFeaturePage && currentModule === 'profile' ? 'active' : ''}`}
                onClick={e => { e.preventDefault(); navigate('profile'); }}
              >
                <span className="nav-icon"><UserIcon size={18} /></span>
                <span className="nav-text nav-text-bold">My Profile</span>
              </a>
            </li>
          </ul>

          {permittedSaFeatures.length > 0 && (
            <>
              <div className="nav-section-label">Super Admin Panel ({permittedSaFeatures.length})</div>
              <ul className="nav-list">
                {permittedSaFeatures.map(feat => (
                  <li className="nav-item" key={feat.slug}>
                    <a
                      href={`#${feat.slug}`}
                      className={`nav-link ${activeFeaturePage?.slug === feat.slug && currentModule !== 'profile' ? 'active' : ''}`}
                      onClick={e => { e.preventDefault(); navigateFeature(feat.slug); }}
                      title={feat.title}
                    >
                      <span className="nav-icon"><ChevronRight size={15} /></span>
                      <span className="nav-text nav-text-bold">{feat.title}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}

          {permittedDevFeatures.length > 0 && (
            <>
              <div className="nav-section-label">Developer Panel ({permittedDevFeatures.length})</div>
              <ul className="nav-list">
                {permittedDevFeatures.map(feat => (
                  <li className="nav-item" key={feat.slug}>
                    <a
                      href={`#${feat.slug}`}
                      className={`nav-link ${activeFeaturePage?.slug === feat.slug && currentModule !== 'profile' ? 'active' : ''}`}
                      onClick={e => { e.preventDefault(); navigateFeature(feat.slug); }}
                      title={feat.title}
                    >
                      <span className="nav-icon"><Terminal size={15} /></span>
                      <span className="nav-text nav-text-bold">{feat.title}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}

          {NAV_ITEMS.some(i => i.section === 'owner' && hasAccess(i.key)) && (
            <>
              <div className="nav-section-label">Owner Executive Suite</div>
              <ul className="nav-list">
                {NAV_ITEMS.filter(i => i.section === 'owner' && hasAccess(i.key)).map(item => (
                  <li className="nav-item" key={item.key}>
                    <a
                      href={`#${item.key}`}
                      className={`nav-link ${currentModule === item.key ? 'active' : ''}`}
                      onClick={e => { e.preventDefault(); navigate(item.key); }}
                    >
                      <span className="nav-icon">{item.icon}</span>
                      <span className="nav-text">{item.label}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}

          {NAV_ITEMS.some(i => i.section === 'main' && hasAccess(i.key)) && (
            <>
              <div className="nav-section-label">Main Modules</div>
              <ul className="nav-list">
                {NAV_ITEMS.filter(i => i.section === 'main' && hasAccess(i.key)).map(item => (
                  <li className="nav-item" key={item.key}>
                    <a
                      href={`#${item.key}`}
                      className={`nav-link ${currentModule === item.key ? 'active' : ''}`}
                      onClick={e => { e.preventDefault(); navigate(item.key); }}
                    >
                      <span className="nav-icon">{item.icon}</span>
                      <span className="nav-text">{item.label}</span>
                      {item.key === 'frontdesk' && expectedArrivalsCount > 0 && <span className="nav-pill">{expectedArrivalsCount}</span>}
                      {item.key === 'housekeeping' && dirtyCount > 0 && <span className="nav-pill pill-warning">{dirtyCount}</span>}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}

          {NAV_ITEMS.some(i => i.section === 'ops' && hasAccess(i.key)) && (
            <>
              <div className="nav-section-label">Operations &amp; Finance</div>
              <ul className="nav-list">
                {NAV_ITEMS.filter(i => i.section === 'ops' && hasAccess(i.key)).map(item => (
                  <li className="nav-item" key={item.key}>
                    <a
                      href={`#${item.key}`}
                      className={`nav-link ${currentModule === item.key ? 'active' : ''}`}
                      onClick={e => { e.preventDefault(); navigate(item.key); }}
                    >
                      <span className="nav-icon">{item.icon}</span>
                      <span className="nav-text">{item.label}</span>
                      {item.key === 'maintenance' && openMaintCount > 0 && <span className="nav-pill pill-danger">{openMaintCount}</span>}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="user-pill" onClick={() => setUserMenuOpen(o => !o)} role="button" tabIndex={0}>
            <div className="avatar-wrap">
              <span className="avatar-initials">{user.initials}</span>
              <span className="status-indicator online" />
            </div>
            <div className="user-info">
              <span className="user-name">{user.full_name}</span>
              <span className="user-role">{user.role_label}</span>
            </div>
            <ChevronDown size={14} className="chevron-icon" />
          </div>
        </div>
      </aside>

      {mobileMenuOpen && <div className="mobile-backdrop active" onClick={() => setMobileMenuOpen(false)} />}

      <div className="main-wrapper">
        <header className="top-nav">
          <div className="top-nav-left">
            <button
              className={`mobile-menu-btn always-visible-hamburger ${!sidebarCollapsed ? 'hamburger-desktop-hidden' : ''} ${mobileMenuOpen ? 'hamburger-mobile-hidden' : ''}`}
              onClick={handleHamburgerClick}
              aria-label="Toggle Feature Hamburger Menu"
              title="Open Feature Navigation Menu"
            >
              <Menu size={20} />
            </button>
            <div className="breadcrumb-area">
              <span className="breadcrumb-root">{activeHotelTitle}</span>
              <span className="breadcrumb-separator">/</span>
              <span className="breadcrumb-current">{currentNavLabel}</span>
            </div>
          </div>

          {user.hotel_id && (
            <div className="top-nav-center">
              <div className="global-search-container">
                <Search size={15} className="search-icon" />
                <input
                  ref={searchInputRef}
                  id="global-search-input"
                  type="text"
                  placeholder="Search guests, room #, booking ID..."
                  value={searchQ}
                  onChange={e => setSearchQ(e.target.value)}
                  autoComplete="off"
                />
                <kbd className="search-kbd">⌘K</kbd>

                {searchRes && (
                  <div className="search-dropdown">
                    {searchRes.rooms.map(r => (
                      <div key={r.number} className="search-result-item" onClick={() => { setSearchQ(''); setSearchRes(null); navigate('rooms'); }}>
                        <div><div className="search-res-title">Room {r.number} ({r.type})</div><div className="search-res-sub">{r.status}</div></div>
                        <span className="badge-tag">{formatINR(r.tariff)}</span>
                      </div>
                    ))}
                    {searchRes.reservations.map(r => (
                      <div key={r.id} className="search-result-item" onClick={() => { setSearchQ(''); setSearchRes(null); setFolioResId(r.id); }}>
                        <div><div className="search-res-title">{r.guest_name}</div><div className="search-res-sub">{r.id} • Rm {r.room_number}</div></div>
                        <span className="badge-tag tag-success">Folio</span>
                      </div>
                    ))}
                    {searchRes.guests.map(g => (
                      <div key={g.id} className="search-result-item" onClick={() => { setSearchQ(''); setSearchRes(null); navigate('guests'); }}>
                        <div><div className="search-res-title">{g.full_name}</div><div className="search-res-sub">{g.phone}</div></div>
                        <span className="badge-tag">{g.loyalty_tier}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="top-nav-right">
            <div className="live-clock-badge">
              <span className="clock-dot" />
              <span>{clockStr}</span>
              <span className="date-divider">•</span>
              <span>{dateStr}</span>
            </div>

            {hasAccess('reservations') && user.hotel_id && (
              <button className="btn btn-gold btn-sm" onClick={() => setActiveModal('new-reservation')}>
                <Plus size={14} /> <span>New Booking</span>
              </button>
            )}

            {user.hotel_id && (
              <div className="dropdown-wrapper">
                <button className="icon-btn" onClick={() => { setNotifOpen(o => !o); setUserMenuOpen(false); }} title="Notifications">
                  <Bell size={18} />
                  {unreadNotifs > 0 && <span className="notif-badge">{unreadNotifs}</span>}
                </button>
                {notifOpen && (
                  <div className="dropdown-card notif-card">
                    <div className="notif-header">
                      <div className="notif-title-group"><h4>Notifications</h4><span className="badge-subtle">{unreadNotifs} Unread</span></div>
                      <button className="text-link-btn" onClick={markAllRead}>Mark all read</button>
                    </div>
                    <div className="notif-list">
                      {notifications.length === 0 ? (
                        <div style={{ padding: 16, textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.8rem' }}>No alerts</div>
                      ) : notifications.map(n => (
                        <div key={n.id} className={`notif-item ${n.is_read ? '' : 'unread'}`} onClick={() => markOneRead(n.id)}>
                          <div className="notif-item-content">
                            <div className="notif-item-title">{n.title}</div>
                            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>{n.description}</div>
                            <span className="notif-item-time">{n.created_at}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              className="icon-btn"
              onClick={() => setTheme(t => (t === 'liquid' ? 'light' : t === 'light' ? 'dark' : 'liquid'))}
              title={`Theme: ${theme.toUpperCase()}`}
            >
              {theme === 'liquid' ? <Droplets size={17} /> : theme === 'light' ? <Sun size={17} /> : <Moon size={17} />}
            </button>

            <div className="dropdown-wrapper">
              <button className="avatar-btn" onClick={() => { setUserMenuOpen(o => !o); setNotifOpen(false); }}>
                <span className="avatar-initials">{user.initials}</span>
              </button>
              {userMenuOpen && (
                <div className="dropdown-card user-menu-card">
                  <div className="user-menu-header">
                    <p className="user-menu-name">{user.full_name}</p>
                    <p className="user-menu-email">{user.email}</p>
                    <span className="user-role-badge">{user.role_label}</span>
                  </div>
                  <div className="user-menu-divider" />
                  <ul className="user-menu-list">
                    <li>
                      <button className="user-menu-item" style={{ width: '100%', background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer' }}
                        onClick={() => { setUserMenuOpen(false); navigate('profile'); }}>
                        <UserIcon size={15} /> My Profile
                      </button>
                    </li>
                    {user.hotel_id && (
                      <li>
                        <button className="user-menu-item" style={{ width: '100%', background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer' }}
                          onClick={() => { setUserMenuOpen(false); setShiftModalOpen(true); }}>
                          <Clock size={15} /> Shift Handover ({activeShift?.status || 'Closed'})
                        </button>
                      </li>
                    )}
                    {hasAccess('settings') && (
                      <li>
                        <button className="user-menu-item" style={{ width: '100%', background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer' }}
                          onClick={() => { setUserMenuOpen(false); navigate('settings'); }}>
                          <Settings size={15} /> Property Settings
                        </button>
                      </li>
                    )}
                    <li className="user-menu-divider" />
                    <li>
                      <button className="user-menu-item text-danger" style={{ width: '100%', background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer' }}
                        onClick={() => { setUserMenuOpen(false); logout(); }}>
                        <LogOut size={15} /> Sign Out
                      </button>
                    </li>
                  </ul>
                </div>
              )}
            </div>
          </div>
        </header>

        {subscriptionAlert?.inGrace && (
          <div role="alert" className="subscription-grace-banner">
            <AlertTriangle size={20} style={{ flexShrink: 0 }} />
            <span>
              <strong>SUBSCRIPTION EXPIRED — 1-DAY BONUS GRACE ACTIVE:</strong>{' '}
              {subscriptionAlert.warning || 'Please contact your Super Admin to extend your subscription immediately before automatic suspension.'}
            </span>
          </div>
        )}

        <main className="content-viewport">
          {currentModule === 'profile' ? (
            <ProfilePage />
          ) : activeFeaturePage ? (
            <FeatureWorkspacePage page={activeFeaturePage} />
          ) : (
            <>
              {currentModule === 'superadmin' && hasAccess('superadmin') && <SuperAdminPage />}
              {currentModule === 'superadmin-ops' && hasAccess('superadmin-ops') && <SuperAdminOpsPage />}
              {currentModule === 'developer' && hasAccess('developer') && <DeveloperPage />}
              {currentModule === 'developer-ops' && hasAccess('developer-ops') && <DeveloperOpsPage />}
              {currentModule === 'owner-overview' && hasAccess('owner-overview') && (
                <OwnerOverviewPage
                  onNavigate={navigate}
                  onPropertyChanged={() => { loadOwnedProperties(); loadDashboard(); }}
                />
              )}
              {currentModule === 'owner-hospitality' && hasAccess('owner-hospitality') && <OwnerHospitalityPage />}
              {currentModule === 'owner-workforce' && hasAccess('owner-workforce') && <OwnerWorkforcePage />}
              {currentModule === 'owner-growth' && hasAccess('owner-growth') && <OwnerGrowthPage />}
              {currentModule === 'owner-governance' && hasAccess('owner-governance') && <OwnerGovernancePage />}
              {currentModule === 'team' && hasAccess('team') && <TeamPage />}
              {currentModule === 'dashboard' && hasAccess('dashboard') && (
                <DashboardPage
                  data={dashData}
                  loading={dashLoading}
                  onRefresh={loadDashboard}
                  onOpenModal={setActiveModal}
                  onOpenFolio={setFolioResId}
                  onNavigate={navigate}
                  userName={user.full_name}
                />
              )}
              {currentModule === 'frontdesk' && <FrontDeskPage onOpenModal={setActiveModal} onOpenFolio={setFolioResId} />}
              {currentModule === 'reservations' && (
                <ReservationsPage
                  businessDate={dashData?.businessDate || new Date().toISOString().slice(0, 10)}
                  onOpenModal={setActiveModal}
                  onOpenFolio={setFolioResId}
                />
              )}
              {currentModule === 'rooms' && <RoomsPage />}
              {currentModule === 'guests' && <GuestsPage onOpenModal={setActiveModal} onOpenFolio={setFolioResId} />}
              {currentModule === 'housekeeping' && <HousekeepingPage onOpenModal={setActiveModal} />}
              {currentModule === 'restaurant' && <RestaurantPage />}
              {currentModule === 'inventory' && <InventoryPage />}
              {currentModule === 'purchases' && <PurchasesPage />}
              {currentModule === 'finance' && (
                <FinancePage
                  onOpenModal={setActiveModal}
                  onOpenFolio={setFolioResId}
                  onOpenShiftModal={() => setShiftModalOpen(true)}
                  onRefreshShell={() => loadDashboard()}
                />
              )}
              {currentModule === 'staff' && <StaffPage />}
              {currentModule === 'maintenance' && <MaintenancePage />}
              {currentModule === 'reports' && <ReportsPage />}
              {currentModule === 'engines' && <EngineHubPage />}
              {currentModule === 'settings' && <SettingsPage onRefreshShell={() => loadDashboard()} />}
            </>
          )}

          <footer className="pms-footer">
            <span>{activeHotelTitle}</span>
            <span>
              Developed with ❤️ by{' '}
              <a href="https://abhirambehera.netlify.app" target="_blank" rel="noopener noreferrer">
                Abhiram
              </a>
            </span>
          </footer>
        </main>
      </div>

      <QuickModals
        activeModal={activeModal}
        rooms={dashData?.rooms || []}
        businessDate={dashData?.businessDate || new Date().toISOString().slice(0, 10)}
        onClose={() => setActiveModal(null)}
        onSuccess={() => loadDashboard()}
      />

      <FolioInvoiceModal
        reservationId={folioResId}
        onClose={() => setFolioResId(null)}
        onUpdated={() => loadDashboard()}
      />

      <ShiftHandoverModal
        open={shiftModalOpen}
        onClose={() => setShiftModalOpen(false)}
      />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <PmsShell />
      </AuthProvider>
    </ToastProvider>
  );
}
