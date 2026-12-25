import React, { useState } from 'react';
import { ShieldCheck, KeyRound, Building2, Globe } from 'lucide-react';
import { signInWithGoogle, setStaffSessionToken } from '../lib/firebase.ts';
import type { Lang } from '../lib/i18n.ts';

interface LoginScreenProps {
  lang: Lang;
  onToggleLang: () => void;
  onStaffSignedIn: () => Promise<void>;
}

export function LoginScreen({ lang, onToggleLang, onStaffSignedIn }: LoginScreenProps) {
  const [mode, setMode] = useState<'google' | 'staff'>('google');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleGoogleSignIn = async () => {
    setError('');
    setLoading(true);
    try {
      setStaffSessionToken(null);
      await signInWithGoogle();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/staff-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.error || 'Invalid staff credentials.');
        return;
      }
      setStaffSessionToken(data.token);
      await onStaffSignedIn();
    } catch {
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
                    setMode('google');
                    setError('');
                  }}
                  className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'google'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lang === 'ne' ? 'मालिक / Google लगइन' : 'Owner / Google Sign-In'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('staff');
                    setError('');
                  }}
                  className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'staff'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lang === 'ne' ? 'स्टाफ लगइन' : 'Staff Password Login'}
                </button>
              </div>

              {mode === 'google' ? (
                <div className="space-y-5">
                  <div>
                    <h2 className="font-display text-xl font-bold text-slate-900">
                      {lang === 'ne' ? 'फार्मेसी ड्यासबोर्डमा प्रवेश' : 'Sign in to Pharmacy ERP'}
                    </h2>
                    <p className="text-sm text-slate-500 mt-1">
                      {lang === 'ne'
                        ? 'तपाईंको Google खाताबाट सुरक्षित रूपमा लगइन गर्नुहोस्। पहिलो लगइनलाई मालिक (Owner) अधिकार प्राप्त हुन्छ।'
                        : 'Authenticate securely with your Google account. The primary account receives full Owner permissions.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleGoogleSignIn}
                    className="w-full py-3 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-medium text-sm rounded-lg transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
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

                  <div className="pt-3 border-t border-slate-100 text-xs text-slate-500 flex items-start gap-2">
                    <Building2 className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <span>
                      Connected to PostgreSQL with Himalayan Care Pharmacy demo inventory, FEFO batches, and Nepal BS calendar ready to test.
                    </span>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleStaffLogin} className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-slate-900">
                      {lang === 'ne' ? 'स्टाफ खाता लगइन' : 'Staff Account Login'}
                    </h2>
                    <p className="text-sm text-slate-500 mt-1">
                      {lang === 'ne'
                        ? 'मालिकले बनाइदिएको युजरनेम र पासवर्ड प्रयोग गर्नुहोस्।'
                        : 'Use the username and password created by your pharmacy owner in Staff & Roles.'}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Username or Email
                    </label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="e.g. cashier1"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter staff password"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-medium text-sm rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    {loading ? 'Verifying...' : 'Sign In as Staff'}
                  </button>
                </form>
              )}

              {error && (
                <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {error}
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
