import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  LayoutDashboard,
  Keyboard,
  ReceiptText,
  Pill,
  Boxes,
  CalendarClock,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  CreditCard,
  RotateCcw,
  QrCode,
  BookOpen,
  BarChart3,
  Shield,
  Settings,
  LogOut,
  Globe,
  Menu,
  X,
} from 'lucide-react';
import {
  auth,
  authFetch,
  getStaffSessionToken,
  logOutFirebase,
  setStaffSessionToken,
} from './lib/firebase.ts';
import { todayAd, todayBs } from './lib/bsDate.ts';
import { t, type Lang } from './lib/i18n.ts';
import type { AuthUser, NavKey, PharmacyInfo } from './types/erp.ts';

import { LoginScreen } from './components/LoginScreen.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { PosBillingView } from './components/PosBillingView.tsx';
import { SalesHistoryView } from './components/SalesHistoryView.tsx';
import { MedicinesView } from './components/MedicinesView.tsx';
import { InventoryAndBatchesView } from './components/InventoryAndBatchesView.tsx';
import { PurchasesView } from './components/PurchasesView.tsx';
import { PartiesAndDuesView } from './components/PartiesAndDuesView.tsx';
import { ReturnsAndQrView } from './components/ReturnsAndQrView.tsx';
import { AccountingAndReportsView } from './components/AccountingAndReportsView.tsx';
import { StaffAndSettingsView } from './components/StaffAndSettingsView.tsx';

interface NavItemDef {
  key: NavKey;
  labelKey: string;
  icon: React.ComponentType<{ className?: string }>;
  permission: string;
}

const NAV_ITEMS: NavItemDef[] = [
  { key: 'dashboard', labelKey: 'nav_dashboard', icon: LayoutDashboard, permission: 'dashboard:view' },
  { key: 'pos', labelKey: 'nav_pos', icon: Keyboard, permission: 'pos:bill' },
  { key: 'sales', labelKey: 'nav_sales', icon: ReceiptText, permission: 'sales:view' },
  { key: 'medicines', labelKey: 'nav_medicines', icon: Pill, permission: 'dashboard:view' },
  { key: 'inventory', labelKey: 'nav_inventory', icon: Boxes, permission: 'inventory:view' },
  { key: 'batches', labelKey: 'nav_batches', icon: CalendarClock, permission: 'inventory:view' },
  { key: 'purchases', labelKey: 'nav_purchases', icon: ShoppingCart, permission: 'purchases:manage' },
  { key: 'suppliers', labelKey: 'nav_suppliers', icon: Truck, permission: 'suppliers:manage' },
  { key: 'customers', labelKey: 'nav_customers', icon: Users, permission: 'customers:manage' },
  { key: 'customer_dues', labelKey: 'nav_customer_dues', icon: Wallet, permission: 'dues:manage' },
  { key: 'supplier_dues', labelKey: 'nav_supplier_dues', icon: CreditCard, permission: 'suppliers:manage' },
  { key: 'returns', labelKey: 'nav_returns', icon: RotateCcw, permission: 'returns:manage' },
  { key: 'qr_payments', labelKey: 'nav_qr_payments', icon: QrCode, permission: 'payments:manage' },
  { key: 'accounting', labelKey: 'nav_accounting', icon: BookOpen, permission: 'accounting:view' },
  { key: 'reports', labelKey: 'nav_reports', icon: BarChart3, permission: 'reports:view' },
  { key: 'staff', labelKey: 'nav_staff', icon: Shield, permission: 'staff:view' },
  { key: 'settings', labelKey: 'nav_settings', icon: Settings, permission: 'dashboard:view' },
];

export default function App() {
  const [lang, setLang] = useState<Lang>('en');
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authError, setAuthError] = useState('');
  const [pharmacy, setPharmacy] = useState<PharmacyInfo | null>(null);
  const [activeNav, setActiveNav] = useState<NavKey>('dashboard');
  const [resumeSaleId, setResumeSaleId] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const loadAccountContext = useCallback(
    async (recordLogin = false): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await authFetch(recordLogin ? '/api/auth/me?recordLogin=1' : '/api/auth/me');
        const data = (await res.json().catch(() => ({}))) as {
          user?: AuthUser;
          pharmacy?: PharmacyInfo;
          error?: string;
        };
        if (!res.ok || !data.user) {
          const msg = data.error || 'Unable to verify your login session. Please try again.';
          setUser(null);
          setAuthError(msg);
          return { ok: false, error: msg };
        }
        setUser(data.user);
        setPharmacy(data.pharmacy ?? null);
        setAuthError('');
        setActiveNav((prev) => {
          const allowed = NAV_ITEMS.some(
            (n) =>
              n.key === prev &&
              (data.user!.roleName === 'owner' || data.user!.permissions.includes(n.permission)),
          );
          return allowed ? prev : 'dashboard';
        });
        return { ok: true };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to reach server.';
        setUser(null);
        setAuthError(msg);
        return { ok: false, error: msg };
      }
    },
    [],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      // Do not disturb an active staff/owner password session when Firebase emits null
      if (getStaffSessionToken()) {
        setAuthReady(true);
        return;
      }
      if (fbUser) {
        await loadAccountContext(false);
      } else {
        setUser(null);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, [loadAccountContext]);

  // Global F2 shortcut to jump straight to POS Billing from anywhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2' && user) {
        e.preventDefault();
        setActiveNav('pos');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user]);

  const handleSignOut = async () => {
    try {
      if (getStaffSessionToken()) {
        await authFetch('/api/auth/logout', { method: 'POST' });
      }
    } catch {
      // ignore network error on sign-out
    } finally {
      setStaffSessionToken(null);
      await logOutFirebase().catch(() => {});
      setUser(null);
      setAuthError('');
      setActiveNav('dashboard');
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        Loading Nepal Pharmacy ERP...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        lang={lang}
        externalError={authError}
        onClearExternalError={() => setAuthError('')}
        onToggleLang={() => setLang((l) => (l === 'en' ? 'ne' : 'en'))}
        onSignedIn={loadAccountContext}
      />
    );
  }

  const visibleNav = NAV_ITEMS.filter(
    (item) => user.roleName === 'owner' || user.permissions.includes(item.permission),
  );

  const activeNavMeta = NAV_ITEMS.find((n) => n.key === activeNav);

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Mobile overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar (256px) */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform duration-150 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center font-display font-bold text-sm shrink-0">
              Rx
            </div>
            <div className="min-w-0">
              <div className="font-display font-bold text-sm text-slate-900 truncate">
                {lang === 'ne' && pharmacy?.nepaliName
                  ? pharmacy.nepaliName
                  : pharmacy?.name || t(lang, 'appName')}
              </div>
              <div className="text-[11px] text-slate-500 font-mono-num truncate">
                PAN {pharmacy?.panNumber || '604829135'} · FY {pharmacy?.fiscalYearBs || '2083/84'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveNav(item.key);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-teal-50 text-teal-800 font-semibold'
                    : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-700' : 'text-slate-400'}`} />
                <span className="truncate">{t(lang, item.labelKey)}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 text-xs space-y-2 shrink-0">
          <div className="px-2">
            <div className="font-semibold text-slate-900 truncate">{user.fullName}</div>
            <div className="text-[11px] text-slate-500 capitalize truncate">
              {user.roleName} · @{user.username}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t(lang, 'signOut')}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Contextual Top Bar */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              <span>{t(lang, 'appName')}</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="font-semibold text-slate-900">
                {activeNavMeta ? t(lang, activeNavMeta.labelKey) : 'Dashboard'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-xs font-mono-num text-slate-500 whitespace-nowrap">
              BS {todayBs()} · AD {todayAd()}
            </span>
            <button
              type="button"
              onClick={() => setLang((l) => (l === 'en' ? 'ne' : 'en'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Globe className="w-3.5 h-3.5 text-teal-700" />
              {lang === 'en' ? 'नेपाली' : 'EN'}
            </button>
            {activeNav !== 'pos' && (user.roleName === 'owner' || user.permissions.includes('pos:bill')) && (
              <button
                type="button"
                onClick={() => setActiveNav('pos')}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer whitespace-nowrap"
              >
                POS (F2)
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {activeNav === 'dashboard' && <DashboardView lang={lang} onNavigate={setActiveNav} />}
          {activeNav === 'pos' && (
            <PosBillingView
              lang={lang}
              pharmacy={pharmacy}
              resumeSaleId={resumeSaleId}
              onClearResume={() => setResumeSaleId(null)}
            />
          )}
          {activeNav === 'sales' && (
            <SalesHistoryView
              lang={lang}
              user={user}
              onResumeSuspended={(id) => {
                setResumeSaleId(id);
                setActiveNav('pos');
              }}
            />
          )}
          {activeNav === 'medicines' && <MedicinesView />}
          {activeNav === 'inventory' && <InventoryAndBatchesView mode="inventory" lang={lang} />}
          {activeNav === 'batches' && <InventoryAndBatchesView mode="batches" lang={lang} />}
          {activeNav === 'purchases' && <PurchasesView lang={lang} />}
          {activeNav === 'suppliers' && <PartiesAndDuesView mode="suppliers" lang={lang} />}
          {activeNav === 'customers' && <PartiesAndDuesView mode="customers" lang={lang} />}
          {activeNav === 'customer_dues' && <PartiesAndDuesView mode="customer_dues" lang={lang} />}
          {activeNav === 'supplier_dues' && <PartiesAndDuesView mode="supplier_dues" lang={lang} />}
          {activeNav === 'returns' && <ReturnsAndQrView mode="returns" lang={lang} />}
          {activeNav === 'qr_payments' && <ReturnsAndQrView mode="qr_payments" lang={lang} />}
          {activeNav === 'accounting' && <AccountingAndReportsView mode="accounting" lang={lang} />}
          {activeNav === 'reports' && <AccountingAndReportsView mode="reports" lang={lang} />}
          {activeNav === 'staff' && (
            <StaffAndSettingsView
              mode="staff"
              currentUser={user}
              onPharmacyUpdated={async () => {
                await loadAccountContext(false);
              }}
            />
          )}
          {activeNav === 'settings' && (
            <StaffAndSettingsView
              mode="settings"
              currentUser={user}
              onPharmacyUpdated={async () => {
                await loadAccountContext(false);
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
