import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  LogOut,
  MailCheck,
  MapPin,
  QrCode,
  ScanFace,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import firebaseConfig from '../firebase-applet-config.json';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PortalAccessCard } from './components/PortalAccessCard';
import { StudentPortal } from './pages/StudentPortal';
import { FacultyDashboard } from './pages/FacultyDashboard';
import { AdminDashboard } from './pages/AdminDashboard';

function AppShell() {
  const {
    user,
    authReady,
    loadingRole,
    isAdmin,
    adminBootstrapClaimed,
    activePortal,
    setActivePortal,
    signingIn,
    authError,
    authNotice,
    clearAuthError,
    claimInitialAdmin,
    loginWithGoogle,
    loginWithEmail,
    signupWithEmail,
    resendVerification,
    refreshEmailVerification,
    sendPasswordReset,
    logout,
  } = useAuth();

  const [checkingVerification, setCheckingVerification] = useState(false);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  return (
    <div className="min-h-screen bg-[#070D1A] text-slate-100 flex flex-col">
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#070D1A]/90 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <a
            href="/"
            className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            VeriCampus
          </a>

          {user && user.emailVerified ? (
            <nav className="flex items-center gap-5 text-sm font-medium">
              <button
                type="button"
                onClick={() => setActivePortal('student')}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  activePortal === 'student'
                    ? 'border-blue-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Student
              </button>
              <button
                type="button"
                onClick={() => setActivePortal('faculty')}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  activePortal === 'faculty'
                    ? 'border-blue-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Faculty
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setActivePortal('admin')}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                    activePortal === 'admin'
                      ? 'border-blue-500 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Admin
                </button>
              )}
            </nav>
          ) : (
            <div className="hidden sm:flex items-center gap-6 text-xs text-slate-400">
              <span className="whitespace-nowrap">Dynamic QR</span>
              <span className="whitespace-nowrap">GPS Geofencing</span>
              <span className="whitespace-nowrap">Face Authentication</span>
            </div>
          )}

          <div className="shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => void logout()}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium flex items-center gap-2 whitespace-nowrap transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            ) : (
              <span className="text-xs text-slate-400 whitespace-nowrap">
                Email &amp; Password · Google
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {authError && (
          <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs sm:text-sm text-rose-200 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-2">
                <p>{authError}</p>
                {authError.includes('Authorized domains') && typeof window !== 'undefined' && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span className="px-2 py-1 rounded-lg bg-[#0B1325] border border-slate-700 font-mono text-[11px] text-slate-200">
                      {window.location.hostname}
                    </span>
                    <a
                      href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
                    >
                      Open Firebase Authorized Domains
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}
                {authError.includes('Email/Password sign-in is not enabled') && (
                  <a
                    href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
                  >
                    Open Firebase Sign-in Providers
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={clearAuthError}
              aria-label="Dismiss authentication message"
              className="text-rose-300 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {authNotice && (
          <div className="mb-6 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-xs sm:text-sm text-emerald-200 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <p>{authNotice}</p>
            </div>
            <button
              type="button"
              onClick={clearAuthError}
              aria-label="Dismiss notice"
              className="text-emerald-300 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {!authReady || loadingRole ? (
          <div className="py-24 flex flex-col items-center justify-center gap-3 text-sm text-slate-300">
            <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
            <span>Initializing secure session...</span>
          </div>
        ) : !user ? (
          <div className="py-6 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-6 space-y-6">
              <p className="text-xs font-medium text-blue-400">
                College Smart Attendance Platform · Asia/Kolkata Server Time
              </p>
              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.12]">
                Classroom attendance verified by QR, GPS geofencing, and face auth.
              </h1>
              <p className="text-base text-slate-300 max-w-2xl leading-relaxed">
                Sign in or create an account with <strong className="text-white">Email &amp; Password</strong> from any phone or browser—no shared Google account needed. Faculty generate expiring QR codes; students scan QR, verify classroom GPS, and pass live face authentication to mark present.
              </p>

              <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
                <h2 className="text-sm font-semibold text-white">
                  Enforced Attendance Pipeline
                </h2>
                <div className="divide-y divide-slate-800 text-sm">
                  <div className="py-3 flex items-start gap-3">
                    <QrCode className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium text-white text-xs sm:text-sm">1. Dynamic Expiring QR Code</p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Single-session 10s/30s QR tokens hashed on the backend with instant revocation.
                      </p>
                    </div>
                  </div>
                  <div className="py-3 flex items-start gap-3">
                    <MapPin className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium text-white text-xs sm:text-sm">2. Server-Side GPS Geofencing</p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Fresh device GPS checked via Haversine distance against the classroom radius.
                      </p>
                    </div>
                  </div>
                  <div className="py-3 flex items-start gap-3">
                    <ScanFace className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium text-white text-xs sm:text-sm">3. Live Face Authentication</p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        MediaPipe liveness check and 1:1 biometric match required before marking present.
                      </p>
                    </div>
                  </div>
                  <div className="py-3 flex items-start gap-3">
                    <Clock className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium text-white text-xs sm:text-sm">4. Server Time &amp; Anti-Duplicate Lock</p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Asia/Kolkata server clock and atomic one-attendance-per-session recording.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6 lg:max-w-lg lg:ml-auto w-full">
              <PortalAccessCard
                signingIn={signingIn}
                onEmailSignIn={loginWithEmail}
                onEmailSignUp={signupWithEmail}
                onForgotPassword={sendPasswordReset}
                onGoogleAuth={loginWithGoogle}
              />
            </div>
          </div>
        ) : !user.emailVerified ? (
          <div className="max-w-lg mx-auto py-10">
            <div className="rounded-2xl bg-[#111C33] border border-blue-500/35 p-6 sm:p-8 space-y-5 text-center">
              <MailCheck className="w-12 h-12 text-blue-400 mx-auto" />
              <div className="space-y-2">
                <h2 className="text-xl font-bold text-white">Verify Your Email Address</h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  We sent a verification link to{' '}
                  <span className="font-mono text-blue-300">{user.email}</span>. Click the link in
                  your email (check Spam/Junk too), then tap the button below to continue into
                  VeriCampus.
                </p>
              </div>
              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  disabled={checkingVerification}
                  onClick={() => {
                    setCheckingVerification(true);
                    void refreshEmailVerification().finally(() => setCheckingVerification(false));
                  }}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
                >
                  {checkingVerification && <Loader2 className="w-4 h-4 animate-spin" />}
                  I Have Verified My Email
                </button>
                <button
                  type="button"
                  onClick={() => void resendVerification()}
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium"
                >
                  Resend Verification Email
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="w-full min-h-[40px] px-4 py-2 rounded-xl text-slate-400 hover:text-white text-xs font-medium"
                >
                  Sign Out / Use Another Account
                </button>
              </div>
            </div>
          </div>
        ) : activePortal === 'admin' && !isAdmin ? (
          <div className="max-w-xl mx-auto py-10">
            <div className="rounded-2xl bg-[#111C33] border border-amber-500/35 p-6 sm:p-8 space-y-5">
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-8 h-8 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1.5">
                  <h2 className="text-lg font-bold text-white">Administrator Access Not Enabled Yet</h2>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    You are signed in as{' '}
                    <span className="font-mono text-white">{user.email}</span>, which does not
                    currently have the Administrator role.
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-[#0B1325] border border-slate-800 p-3.5 text-xs space-y-1">
                <p className="text-slate-400">Your Firebase UID (share with an existing admin to grant Admin access):</p>
                <p className="font-mono text-blue-300 break-all select-all">{user.uid}</p>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {!adminBootstrapClaimed && (
                  <button
                    type="button"
                    onClick={() => void claimInitialAdmin()}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                  >
                    Claim Initial Admin Role
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActivePortal('student')}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium"
                >
                  Open Student Portal
                </button>
                <button
                  type="button"
                  onClick={() => setActivePortal('faculty')}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium"
                >
                  Open Faculty Portal
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-xs font-medium"
                >
                  Sign Out &amp; Use Admin Account
                </button>
              </div>
            </div>
          </div>
        ) : activePortal === 'admin' && isAdmin ? (
          <AdminDashboard />
        ) : activePortal === 'faculty' ? (
          <FacultyDashboard />
        ) : (
          <div className="space-y-6">
            {!isAdmin && !adminBootstrapClaimed && (
              <div className="rounded-2xl bg-[#111C33] border border-blue-500/40 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-white">
                    Initial System Setup — Administrator Provisioning Available
                  </p>
                  <p className="text-xs text-slate-300">
                    No initial administrator has claimed system ownership yet. If you are the designated campus administrator (<span className="font-mono">{user.email}</span>), you can claim the one-time initial administrator role. Once claimed, this setup option locks permanently.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void claimInitialAdmin()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  Claim Initial Admin Role
                </button>
              </div>
            )}
            <StudentPortal />
          </div>
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
