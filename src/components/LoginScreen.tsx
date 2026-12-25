import React, { useState } from 'react';
import { ShieldCheck, KeyRound, Building2, Globe, Eye, EyeOff } from 'lucide-react';
import {
  formatFirebaseAuthError,
  logOutFirebase,
  setStaffSessionToken,
  signInWithGoogle,
} from '../lib/firebase.ts';
import type { Lang } from '../lib/i18n.ts';

interface LoginScreenProps {
  lang: Lang;
  externalError?: string;
  onClearExternalError?: () => void;
  onToggleLang: () => void;
  onSignedIn: (recordLogin?: boolean) => Promise<{ ok: boolean; error?: string }>;
}

export function LoginScreen({
  lang,
  externalError = '',
  onClearExternalError,
  onToggleLang,
  onSignedIn,
}: LoginScreenProps) {
  const [mode, setMode] = useState<'owner' | 'staff'>('owner');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const visibleError = error || externalError;

  const clearErrors = () => {
    setError('');
    onClearExternalError?.();
  };

  const handleGoogleSignIn = async () => {
    clearErrors();
    setLoading(true);
    try {
      setStaffSessionToken(null);
      await signInWithGoogle();
      const result = await onSignedIn(true);
      if (!result.ok) {
        setError(result.error || 'Unable to verify your Google account with the server.');
        await logOutFirebase().catch(() => {});
      }
    } catch (err: unknown) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent, portal: 'owner' | 'staff') => {
    e.preventDefault();
    clearErrors();
    if (!username.trim() || !password) {
      setError('Please enter both username/email and password.');
      return;
    }
    setLoading(true);
    try {
      // Clear any previous Firebase Auth session so it cannot collide with password login
      await logOutFirebase().catch(() => {});
      setStaffSessionToken(null);

      const res = await fetch('/api/auth/staff-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
          portal,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.error || 'Invalid login credentials.');
        return;
      }

      setStaffSessionToken(data.token);
      const result = await onSignedIn(false);
      if (!result.ok) {
        setStaffSessionToken(null);
        setError(result.error || 'Sign-in succeeded, but loading your account failed. Please try again.');
      }
    } catch {
      setStaffSessionToken(null);
      setError('Unable to reach server. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-teal-700 text-white flex items-center justify-center font-display font-bold text-base">
            Rx
          </div>
          <span className="font-display font-bold text-lg text-slate-900 whitespace-nowrap">
            {lang === 'ne' ? 'नेपाल फार्मेसी ERP' : 'Nepal Pharmacy ERP'}
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleLang}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Globe className="w-4 h-4 text-teal-700" />
          {lang === 'en' ? 'नेपाली भाषा' : 'English'}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-10">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <p className="text-sm font-medium text-teal-700">
              {lang === 'ne'
                ? 'नेपालका फार्मेसी तथा मेडिकल हलका लागि पूर्ण वेब प्रणाली'
                : 'Built for Pharmacies & Medical Stores across Nepal'}
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
              एउटै सफ्टवेयर, फार्मेसीको सबै काम
            </h1>
            <p className="text-base text-slate-600 max-w-xl leading-relaxed">
              {lang === 'ne'
                ? 'किबोर्डबाटै छिटो बिलिङ, ब्याच र म्याद व्यवस्थापन (FEFO), पत्ता र ट्याब्लेट हिसाब, ग्राहक उधारो खाता, PAN/VAT बिल, QR भुक्तानी र पूर्ण लेखा व्यवस्थापन एउटै ब्राउजरबाट।'
                : 'Everything a Nepali pharmacy needs, in the browser — keyboard-only POS billing, FEFO batch & expiry protection, strip-to-tablet conversion, udharo customer dues, PAN/VAT invoices with BS dates, eSewa/Khalti/Fonepay QR payments, and double-checked role security.'}
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-200 text-sm text-slate-700">
              <div>
                <div className="font-semibold text-slate-900">F1–F9 POS</div>
                <div className="text-xs text-slate-500 mt-0.5">Mouse-free counter billing</div>
              </div>
              <div>
                <div className="font-semibold text-slate-900">FEFO + Expiry Lock</div>
                <div className="text-xs text-slate-500 mt-0.5">Blocks expired batches</div>
              </div>
              <div>
                <div className="font-semibold text-slate-900">PAN / VAT + BS Date</div>
                <div className="text-xs text-slate-500 mt-0.5">58mm, 80mm & A4 print</div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('owner');
                    clearErrors();
                  }}
                  className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'owner'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lang === 'ne' ? 'मालिक लगइन (Owner)' : 'Owner Login'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('staff');
                    clearErrors();
                  }}
                  className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'staff'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lang === 'ne' ? 'स्टाफ लगइन (Staff)' : 'Staff Login'}
                </button>
              </div>

              {mode === 'owner' ? (
                <div className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-slate-900">
                      {lang === 'ne' ? 'मालिक खाता लगइन' : 'Owner Sign-In'}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      {lang === 'ne'
                        ? 'Google खाता वा तपाईंले सेट गरेको मालिक पासवर्डबाट लगइन गर्नुहोस्।'
                        : 'Sign in with Google or your Owner username/email and password.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleGoogleSignIn}
                    className="w-full py-2.5 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-medium text-sm rounded-lg transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    {loading
                      ? lang === 'ne'
                        ? 'लगइन हुँदैछ...'
                        : 'Signing in...'
                      : lang === 'ne'
                        ? 'Google बाट लगइन गर्नुहोस्'
                        : 'Continue with Google'}
                  </button>

                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-slate-200" />
                    <span className="px-3 text-[11px] font-medium text-slate-400">
                      {lang === 'ne' ? 'वा पासवर्ड प्रयोग गर्नुहोस्' : 'or owner password'}
                    </span>
                    <div className="flex-grow border-t border-slate-200" />
                  </div>

                  <form onSubmit={(e) => void handlePasswordLogin(e, 'owner')} className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {lang === 'ne' ? 'युजरनेम वा इमेल' : 'Owner Username or Email'}
                      </label>
                      <input
                        type="text"
                        required
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="e.g. owner or email@example.com"
                        className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {lang === 'ne' ? 'पासवर्ड' : 'Owner Password'}
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter owner password"
                          className="w-full px-3.5 py-2 pr-10 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-medium text-sm rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4" />
                      {loading
                        ? 'Verifying...'
                        : lang === 'ne'
                          ? 'मालिक पासवर्डबाट लगइन'
                          : 'Sign In as Owner'}
                    </button>
                  </form>

                  <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-start gap-2">
                    <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span>
                      {lang === 'ne'
                        ? 'पहिलो पटक Google बाट लगइन गरी Staff & Roles बाट मालिक पासवर्ड सेट गर्न सकिन्छ।'
                        : 'First time? Sign in with Google, then set an Owner username & password under Staff & Roles for password login.'}
                    </span>
                  </div>
                </div>
              ) : (
                <form onSubmit={(e) => void handlePasswordLogin(e, 'staff')} className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-slate-900">
                      {lang === 'ne' ? 'स्टाफ खाता लगइन' : 'Staff Account Login'}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      {lang === 'ne'
                        ? 'फार्मेसी मालिकले बनाइदिएको युजरनेम (वा इमेल) र पासवर्ड प्रयोग गर्नुहोस्।'
                        : 'Use the username (or email) and password assigned by your pharmacy owner under Staff & Roles.'}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {lang === 'ne' ? 'स्टाफ युजरनेम वा इमेल' : 'Staff Username or Email'}
                    </label>
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="e.g. cashier1"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {lang === 'ne' ? 'पासवर्ड' : 'Password'}
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter staff password"
                        className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-medium text-sm rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    {loading
                      ? 'Verifying...'
                      : lang === 'ne'
                        ? 'स्टाफ लगइन गर्नुहोस्'
                        : 'Sign In as Staff'}
                  </button>

                  <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                    {lang === 'ne'
                      ? 'नयाँ स्टाफ खाता बनाउन वा पासवर्ड रिसेट गर्न मालिक खाताबाट लगइन गरी Staff & Roles मा जानुहोस्।'
                      : 'Need a staff login or password reset? Ask the pharmacy owner to create an account or reset your password in Staff & Roles.'}
                  </div>
                </form>
              )}

              {visibleError && (
                <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                  {visibleError}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      <footer className="w-full max-w-6xl mx-auto px-6 py-4 text-xs text-slate-400 flex items-center justify-between border-t border-slate-200/70">
        <span>Nepal Pharmacy ERP</span>
        <span>PAN / VAT · FEFO · Bikram Sambat Ready</span>
      </footer>
    </div>
  );
}
