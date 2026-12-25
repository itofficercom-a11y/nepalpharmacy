import React, { useEffect, useState } from 'react';
import { UserPlus, Download, Building2, Save, KeyRound, Trash2, X } from 'lucide-react';
import { authFetch, getStaffSessionToken } from '../lib/firebase.ts';
import { downloadJson } from '../lib/exportUtils.ts';
import type { AuthUser, BranchInfo, PharmacyInfo } from '../types/erp.ts';

interface StaffMember {
  id: number;
  email: string;
  username: string;
  fullName: string;
  phone: string;
  roleId: number;
  roleName: string;
  roleDisplayName: string;
  isActive: boolean;
  hasPassword?: boolean;
  hasGoogleLinked?: boolean;
  lastLoginAt: string | null;
}

interface RoleItem {
  id: number;
  name: string;
  displayName: string;
  description: string;
}

interface AuditRow {
  id: number;
  userEmail: string;
  action: string;
  entityType: string;
  summary: string;
  createdAt: string;
}

interface LoginRow {
  id: number;
  email: string;
  method: string;
  status: string;
  createdAt: string;
}

interface StaffAndSettingsViewProps {
  mode: 'staff' | 'settings';
  currentUser: AuthUser;
  onPharmacyUpdated: () => Promise<void>;
}

export function StaffAndSettingsView({
  mode,
  currentUser,
  onPharmacyUpdated,
}: StaffAndSettingsViewProps) {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [loginRows, setLoginRows] = useState<LoginRow[]>([]);
  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);

  const [staffForm, setStaffForm] = useState({
    fullName: '',
    username: '',
    email: '',
    phone: '',
    password: '',
    roleId: '',
    branchId: '',
  });

  // Self-service Owner/Account password & username form
  const [myCreds, setMyCreds] = useState({
    username: currentUser.username,
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [savingCreds, setSavingCreds] = useState(false);

  // Modals for Reset Staff Password & Remove Staff
  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetting, setResetting] = useState(false);

  const [removeTarget, setRemoveTarget] = useState<StaffMember | null>(null);
  const [removing, setRemoving] = useState(false);

  const [pharmacy, setPharmacy] = useState<PharmacyInfo | null>(null);
  const [branchForm, setBranchForm] = useState({ name: '', code: '', address: '', phone: '' });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const canManageStaff = currentUser.roleName === 'owner' || currentUser.permissions.includes('staff:manage');
  const canManageSettings = currentUser.roleName === 'owner' || currentUser.permissions.includes('settings:manage');

  useEffect(() => {
    setMyCreds((prev) => ({ ...prev, username: currentUser.username }));
  }, [currentUser.username]);

  const load = async () => {
    setError('');
    try {
      if (mode === 'staff') {
        const res = await authFetch('/api/staff');
        const data = (await res.json()) as {
          staff?: StaffMember[];
          roles?: RoleItem[];
          branches?: BranchInfo[];
          loginHistory?: LoginRow[];
          auditLogs?: AuditRow[];
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Access denied.');
        setStaff(data.staff || []);
        setRoles(data.roles || []);
        setBranches(data.branches || []);
        setLoginRows(data.loginHistory || []);
        setAuditRows(data.auditLogs || []);
      } else {
        const res = await authFetch('/api/settings');
        const data = (await res.json()) as {
          pharmacy?: PharmacyInfo;
          branches?: BranchInfo[];
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Unable to load settings.');
        setPharmacy(data.pharmacy || null);
        setBranches(data.branches || []);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load data.');
    }
  };

  useEffect(() => {
    void load();
  }, [mode]);

  const handleSaveMyCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (myCreds.newPassword && myCreds.newPassword !== myCreds.confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (myCreds.newPassword && myCreds.newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }

    setSavingCreds(true);
    try {
      const payload: Record<string, string> = {};
      if (myCreds.username.trim() && myCreds.username.trim().toLowerCase() !== currentUser.username.toLowerCase()) {
        payload['username'] = myCreds.username.trim().toLowerCase();
      }
      if (myCreds.newPassword) {
        payload['newPassword'] = myCreds.newPassword;
        if (myCreds.currentPassword) payload['currentPassword'] = myCreds.currentPassword;
      }

      if (Object.keys(payload).length === 0) {
        setError('Enter a new username or password to update.');
        return;
      }

      const res = await authFetch('/api/auth/account', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        username?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Unable to update login credentials.');
        return;
      }

      setMyCreds({
        username: data.username || myCreds.username,
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      });
      setMessage(
        `Login credentials updated! You can sign in using "@${data.username || currentUser.username}" or "${currentUser.email}" with your password.`,
      );
      await onPharmacyUpdated();
      if (mode === 'staff') void load();
    } catch {
      setError('Failed to save login credentials.');
    } finally {
      setSavingCreds(false);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/staff', {
        method: 'POST',
        body: JSON.stringify({
          ...staffForm,
          roleId: Number(staffForm.roleId),
          branchId: staffForm.branchId ? Number(staffForm.branchId) : undefined,
        }),
      });
      const data = (await res.json()) as {
        staff?: { username: string; fullName: string };
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Could not create staff user.');
        return;
      }
      const createdUser = data.staff?.username || staffForm.username.trim().toLowerCase();
      setStaffForm({ fullName: '', username: '', email: '', phone: '', password: '', roleId: '', branchId: '' });
      setMessage(
        `Staff account created! They can now log in on the Staff Login tab using username "@${createdUser}" and the password you set.`,
      );
      void load();
    } catch {
      setError('Failed to create staff account.');
    }
  };

  const handleToggleActive = async (member: StaffMember) => {
    setError('');
    setMessage('');
    try {
      const res = await authFetch(`/api/staff/${member.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !member.isActive }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Update failed.');
        return;
      }
      setMessage(`${member.fullName} is now ${!member.isActive ? 'Active' : 'Disabled'}.`);
      void load();
    } catch {
      setError('Update failed.');
    }
  };

  const handleRoleChange = async (member: StaffMember, nextRoleId: number) => {
    setError('');
    setMessage('');
    try {
      const res = await authFetch(`/api/staff/${member.id}`, {
        method: 'PUT',
        body: JSON.stringify({ roleId: nextRoleId }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Role update failed.');
        return;
      }
      setMessage(`Updated role for ${member.fullName}.`);
      void load();
    } catch {
      setError('Role update failed.');
    }
  };

  const handleResetStaffPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setResetting(true);
    setError('');
    setMessage('');
    try {
      const res = await authFetch(`/api/staff/${resetTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({ newPassword: resetPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Password reset failed.');
        return;
      }
      setMessage(
        `Password updated for ${resetTarget.fullName} (@${resetTarget.username}). Any old sessions were signed out.`,
      );
      setResetTarget(null);
      setResetPassword('');
      void load();
    } catch {
      setError('Password reset failed.');
    } finally {
      setResetting(false);
    }
  };

  const handleConfirmRemoveStaff = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    setError('');
    setMessage('');
    try {
      const res = await authFetch(`/api/staff/${removeTarget.id}`, { method: 'DELETE' });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(data.error || 'Unable to remove staff account.');
        return;
      }
      setMessage(data.message || `Removed staff account ${removeTarget.fullName} (@${removeTarget.username}).`);
      setRemoveTarget(null);
      void load();
    } catch {
      setError('Unable to remove staff account.');
    } finally {
      setRemoving(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pharmacy) return;
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          ...pharmacy,
          defaultVatPercent: parseFloat(pharmacy.defaultVatPercent || '13'),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Failed to save settings.');
        return;
      }
      setMessage('Pharmacy PAN/VAT and tax settings saved.');
      await onPharmacyUpdated();
    } catch {
      setError('Save failed.');
    }
  };

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await authFetch('/api/branches', {
        method: 'POST',
        body: JSON.stringify(branchForm),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Unable to add branch.');
        return;
      }
      setBranchForm({ name: '', code: '', address: '', phone: '' });
      setMessage('New pharmacy branch created.');
      void load();
    } catch {
      setError('Branch creation failed.');
    }
  };

  const handleBackupDownload = async () => {
    try {
      const res = await authFetch('/api/settings/backup');
      const data = await res.json();
      if (res.ok) {
        downloadJson(`nepal-pharmacy-backup-${new Date().toISOString().slice(0, 10)}`, data);
        setMessage('Full database JSON backup downloaded.');
      }
    } catch {
      setError('Backup failed.');
    }
  };

  const myCredentialsCard = (
    <form
      onSubmit={handleSaveMyCredentials}
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-display font-semibold text-sm text-slate-900 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-teal-700" />
            My Login Credentials ({currentUser.roleName === 'owner' ? 'Owner Login' : 'Staff Account'})
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {currentUser.hasPassword
              ? `Password login is enabled for @${currentUser.username} (${currentUser.email}). Update your username or password below.`
              : `Set a password (and optional easy username) so you can also sign in with Owner/Staff Password Login without Google.`}
          </p>
        </div>
        <span
          className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
            currentUser.hasPassword
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              : 'bg-amber-50 text-amber-800 border border-amber-200'
          }`}
        >
          {currentUser.hasPassword ? 'Password Login Enabled' : 'Google Only — No Password Set'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div>
          <label className="block font-semibold text-slate-700 mb-1">Username</label>
          <input
            value={myCreds.username}
            onChange={(e) => setMyCreds({ ...myCreds, username: e.target.value })}
            placeholder="e.g. owner"
            className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
          />
        </div>
        {currentUser.hasPassword && Boolean(getStaffSessionToken()) && (
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Current Password</label>
            <input
              type="password"
              value={myCreds.currentPassword}
              onChange={(e) => setMyCreds({ ...myCreds, currentPassword: e.target.value })}
              placeholder="Required to change password"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg"
            />
          </div>
        )}
        <div>
          <label className="block font-semibold text-slate-700 mb-1">
            New Password <span className="font-normal text-slate-400">(min 6 chars)</span>
          </label>
          <input
            type="password"
            minLength={6}
            value={myCreds.newPassword}
            onChange={(e) => setMyCreds({ ...myCreds, newPassword: e.target.value })}
            placeholder="Enter new password"
            className="w-full px-3 py-2 border border-slate-200 rounded-lg"
          />
        </div>
        <div>
          <label className="block font-semibold text-slate-700 mb-1">Confirm New Password</label>
          <input
            type="password"
            minLength={6}
            value={myCreds.confirmPassword}
            onChange={(e) => setMyCreds({ ...myCreds, confirmPassword: e.target.value })}
            placeholder="Re-enter password"
            className="w-full px-3 py-2 border border-slate-200 rounded-lg"
          />
        </div>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={savingCreds}
            className="w-full py-2 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
          >
            {savingCreds ? 'Saving...' : 'Save Credentials'}
          </button>
        </div>
      </div>
    </form>
  );

  if (mode === 'staff') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Staff, Roles & Audit Trail (स्टाफ लगइन)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage Owner & Staff passwords, backend-enforced role permissions (Owner, Manager, Pharmacist, Cashier, Inventory), login history & audit log
          </p>
        </div>

        {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}
        {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{message}</div>}

        {myCredentialsCard}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {canManageStaff && (
            <form onSubmit={handleCreateStaff} className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
              <div className="font-display font-semibold text-sm text-slate-900 flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-teal-700" />
                Create Staff Account
              </div>
              <input
                required
                value={staffForm.fullName}
                onChange={(e) => setStaffForm({ ...staffForm, fullName: e.target.value })}
                placeholder="Full Name *"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  value={staffForm.username}
                  onChange={(e) => setStaffForm({ ...staffForm, username: e.target.value })}
                  placeholder="Username (e.g. cashier1) *"
                  className="px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
                <input
                  value={staffForm.phone}
                  onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })}
                  placeholder="Phone"
                  className="px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <input
                type="email"
                required
                value={staffForm.email}
                onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })}
                placeholder="Email address *"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
              <input
                type="password"
                required
                minLength={6}
                value={staffForm.password}
                onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
                placeholder="Initial Password (min 6 chars) *"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
              <select
                required
                value={staffForm.roleId}
                onChange={(e) => setStaffForm({ ...staffForm, roleId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Assign Role *</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.displayName} — {r.description}
                  </option>
                ))}
              </select>
              <select
                value={staffForm.branchId}
                onChange={(e) => setStaffForm({ ...staffForm, branchId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Main Branch</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="w-full py-2.5 bg-teal-700 hover:bg-teal-800 text-white font-semibold rounded-lg cursor-pointer"
              >
                Create Staff Account
              </button>
            </form>
          )}

          <div className={`${canManageStaff ? 'lg:col-span-8' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
            <div className="px-4 py-3 border-b border-slate-200 font-display font-semibold text-sm">
              Staff & Owner Directory ({staff.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70">
                    <th className="py-2.5 px-3">Account</th>
                    <th className="py-2.5 px-3">Role</th>
                    <th className="py-2.5 px-3">Login Method</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {staff.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">
                          {m.fullName}
                          {m.id === currentUser.id && (
                            <span className="ml-1.5 text-[10px] font-medium text-teal-700">(You)</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-num">
                          @{m.username} · {m.email}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        {canManageStaff && m.id !== currentUser.id ? (
                          <select
                            value={m.roleId}
                            onChange={(e) => void handleRoleChange(m, Number(e.target.value))}
                            className="px-2 py-1 border border-slate-200 rounded bg-white text-xs"
                          >
                            {roles.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.displayName}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-medium text-slate-800">{m.roleDisplayName}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-600">
                        {m.hasPassword && m.hasGoogleLinked
                          ? 'Google + Password'
                          : m.hasPassword
                            ? 'Password'
                            : m.hasGoogleLinked
                              ? 'Google Only'
                              : 'No Password'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={m.isActive ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
                          {m.isActive ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {canManageStaff && m.id !== currentUser.id && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(m);
                                setResetPassword('');
                              }}
                              className="px-2 py-1 border border-slate-200 rounded text-[11px] text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              Reset Password
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleActive(m)}
                              className="px-2 py-1 border border-slate-200 rounded text-[11px] text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              {m.isActive ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setRemoveTarget(m)}
                              title="Remove account"
                              className="p-1 border border-red-200 rounded text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Audit Trail & Login History */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 font-display font-semibold text-sm">
              Activity & Financial Audit Trail
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              {auditRows.map((a) => (
                <div key={a.id} className="px-4 py-2.5 text-xs">
                  <div className="font-medium text-slate-900">{a.summary}</div>
                  <div className="text-[11px] text-slate-500 font-mono-num">
                    {a.action} · {a.userEmail} · {new Date(a.createdAt).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 font-display font-semibold text-sm">
              Recent Login History
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              {loginRows.map((l) => (
                <div key={l.id} className="px-4 py-2.5 text-xs flex items-center justify-between">
                  <div>
                    <div className="font-medium text-slate-900">{l.email}</div>
                    <div className="text-[11px] text-slate-500">
                      {l.method} · {new Date(l.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <span className={`font-semibold capitalize ${l.status === 'success' ? 'text-emerald-700' : 'text-red-700'}`}>
                    {l.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Reset Staff Password Modal */}
        {resetTarget && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <form
              onSubmit={handleResetStaffPassword}
              className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-base text-slate-900">
                  Reset Password — {resetTarget.fullName}
                </h3>
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-slate-600">
                Set a new login password for <span className="font-mono-num font-semibold">@{resetTarget.username}</span> ({resetTarget.email}). Existing sessions will be signed out immediately.
              </p>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">New Password (min 6 characters)</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  autoFocus
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  placeholder="Enter new password"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 py-2 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetting}
                  className="px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                >
                  {resetting ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Remove Staff Confirmation Modal */}
        {removeTarget && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-base text-slate-900">Remove Staff Account?</h3>
                <button
                  type="button"
                  onClick={() => setRemoveTarget(null)}
                  className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-slate-600 leading-relaxed">
                Are you sure you want to remove <span className="font-semibold text-slate-900">{removeTarget.fullName}</span> (<span className="font-mono-num">@{removeTarget.username}</span>)? Active sessions will be revoked immediately. If this account has historical invoices or audit records, it will be deactivated safely.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRemoveTarget(null)}
                  className="px-4 py-2 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={removing}
                  onClick={() => void handleConfirmRemoveStaff()}
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold rounded-lg cursor-pointer"
                >
                  {removing ? 'Removing...' : 'Remove Account'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // SETTINGS VIEW
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Pharmacy Settings, PAN/VAT & Backups
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure Nepal IRD PAN/VAT details, Bikram Sambat fiscal year, multi-branch counters, and account credentials
          </p>
        </div>

        {canManageSettings && (
          <button
            type="button"
            onClick={() => void handleBackupDownload()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Full JSON Backup
          </button>
        )}
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}
      {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{message}</div>}

      {myCredentialsCard}

      {pharmacy && (
        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
          <h2 className="font-display font-semibold text-sm text-slate-900">
            Pharmacy Legal Profile & Nepal Tax Configuration
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Pharmacy Name (English)</label>
              <input
                value={pharmacy.name}
                onChange={(e) => setPharmacy({ ...pharmacy, name: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Pharmacy Name (नेपाली)</label>
              <input
                value={pharmacy.nepaliName}
                onChange={(e) => setPharmacy({ ...pharmacy, nepaliName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Address</label>
              <input
                value={pharmacy.address}
                onChange={(e) => setPharmacy({ ...pharmacy, address: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Phone</label>
              <input
                value={pharmacy.phone}
                onChange={(e) => setPharmacy({ ...pharmacy, phone: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">PAN Number (IRD)</label>
              <input
                value={pharmacy.panNumber}
                onChange={(e) => setPharmacy({ ...pharmacy, panNumber: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">VAT Number</label>
              <input
                value={pharmacy.vatNumber}
                onChange={(e) => setPharmacy({ ...pharmacy, vatNumber: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">DDA Registration No.</label>
              <input
                value={pharmacy.ddaRegNo}
                onChange={(e) => setPharmacy({ ...pharmacy, ddaRegNo: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Fiscal Year (BS)</label>
              <input
                value={pharmacy.fiscalYearBs}
                onChange={(e) => setPharmacy({ ...pharmacy, fiscalYearBs: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Default VAT Rate (%)</label>
              <input
                type="number"
                step="0.01"
                value={pharmacy.defaultVatPercent}
                onChange={(e) => setPharmacy({ ...pharmacy, defaultVatPercent: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Invoice Prefix</label>
              <input
                value={pharmacy.invoicePrefix}
                onChange={(e) => setPharmacy({ ...pharmacy, invoicePrefix: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div className="flex items-center pt-5">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pharmacy.isVatRegistered}
                  onChange={(e) => setPharmacy({ ...pharmacy, isVatRegistered: e.target.checked })}
                />
                <span>VAT Registered Business</span>
              </label>
            </div>
          </div>

          {canManageSettings && (
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white font-semibold rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save Configuration
              </button>
            </div>
          )}
        </form>
      )}

      {/* Multi-Branch Management */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="font-display font-semibold text-sm text-slate-900 flex items-center gap-2">
          <Building2 className="w-4 h-4 text-teal-700" />
          Pharmacy Branches ({branches.length})
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {branches.map((b) => (
            <div key={b.id} className="p-3.5 border border-slate-200 rounded-lg text-xs">
              <div className="font-semibold text-slate-900">
                {b.name} <span className="font-mono-num text-slate-400">· {b.code}</span>
              </div>
              <div className="text-slate-500 mt-0.5">
                {b.address} {b.phone ? `· ${b.phone}` : ''}
              </div>
            </div>
          ))}
        </div>

        {canManageSettings && (
          <form onSubmit={handleAddBranch} className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs pt-2 border-t border-slate-100">
            <input
              required
              value={branchForm.name}
              onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })}
              placeholder="New Branch Name"
              className="px-3 py-2 border border-slate-200 rounded-lg"
            />
            <input
              required
              value={branchForm.code}
              onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value })}
              placeholder="Code (e.g. PKR-01)"
              className="px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
            />
            <input
              value={branchForm.address}
              onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })}
              placeholder="Address"
              className="px-3 py-2 border border-slate-200 rounded-lg"
            />
            <input
              value={branchForm.phone}
              onChange={(e) => setBranchForm({ ...branchForm, phone: e.target.value })}
              placeholder="Phone"
              className="px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
            />
            <button
              type="submit"
              className="px-4 py-2 bg-slate-900 text-white font-semibold rounded-lg cursor-pointer"
            >
              Add Branch
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
