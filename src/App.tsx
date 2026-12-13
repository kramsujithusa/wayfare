/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import {
  applyActionCode,
  onAuthStateChanged,
  signOut,
} from 'firebase/auth';
import AdminDashboardPage from './components/AdminDashboardPage';
import AuthPage from './components/AuthPage';
import ContactPage from './components/ContactPage';
import Footer from './components/Footer';
import HomePage from './components/HomePage';
import Navbar from './components/Navbar';
import TravelAssistantPage from './components/TravelAssistantPage';
import UserDashboardPage from './components/UserDashboardPage';
import { auth } from './firebase';
import { clearWorkspaceToken } from './services/googleWorkspaceAuth';
import { syncVerifiedUserProfile } from './services/userProfileService';
import { ADMIN_EMAIL, isAdminUser, type AuthUser, type PageRoute } from './types/navigation';

export default function App() {
  const [activePage, setActivePage] = useState<PageRoute>('home');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const suppressAuthRef = useRef(false);

  useEffect(() => {
    const handleEmailActivationRedirect = async () => {
      const params = new URLSearchParams(window.location.search);
      const mode = params.get('mode');
      const oobCode = params.get('oobCode');

      if (mode === 'verifyEmail' && oobCode) {
        try {
          await applyActionCode(auth, oobCode);
          setAuthNotice(
            'Your email is activated! Enter your email and password below to sign in.'
          );
        } catch {
          setAuthError(
            'This activation link has expired or was already used. Please sign in or request a new activation email.'
          );
        } finally {
          window.history.replaceState({}, document.title, window.location.pathname);
          setActivePage('auth');
        }
        return;
      }

      if (params.get('verified') === '1') {
        setAuthNotice(
          'Your email is activated! Enter your email and password below to sign in.'
        );
        window.history.replaceState({}, document.title, window.location.pathname);
        setActivePage('auth');
      }
    };

    void handleEmailActivationRedirect();
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (suppressAuthRef.current) {
        return;
      }

      if (!firebaseUser || !firebaseUser.emailVerified) {
        clearWorkspaceToken();
        setUser(null);
        setAuthReady(true);
        return;
      }

      void syncVerifiedUserProfile(firebaseUser)
        .then((profile) => {
          setUser(profile);
          setAuthReady(true);
        })
        .catch(() => {
          setAuthReady(true);
        });
    });

    return unsubscribe;
  }, []);

  const handleSignOut = () => {
    clearWorkspaceToken();
    void signOut(auth).then(() => {
      setUser(null);
      setActivePage((prev) =>
        prev === 'admin' || prev === 'dashboard' ? 'home' : prev
      );
    });
  };

  const handleSuppressAuthListener = (suppress: boolean) => {
    suppressAuthRef.current = suppress;
  };

  const handleSignInSuccess = (profile: AuthUser) => {
    setUser(profile);
    setAuthReady(true);
    setActivePage(isAdminUser(profile) ? 'admin' : 'dashboard');
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Navbar
        activePage={activePage}
        onNavigate={setActivePage}
        user={authReady ? user : null}
        onSignOut={handleSignOut}
      />

      <main className="flex-1">
        {activePage === 'home' && <HomePage />}
        {activePage === 'assistant' && <TravelAssistantPage />}
        {activePage === 'contact' && <ContactPage />}
        {activePage === 'dashboard' &&
          (user ? (
            <UserDashboardPage
              user={user}
              onProfileUpdated={setUser}
              onNavigate={setActivePage}
            />
          ) : (
            <section className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4">
              <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3">
                <h1 className="text-lg font-bold text-slate-950">
                  Sign in required
                </h1>
                <p className="text-sm text-slate-600">
                  Activate your email from the link sent during sign-up, then sign in with your email and password.
                </p>
                <button
                  type="button"
                  onClick={() => setActivePage('auth')}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors cursor-pointer"
                >
                  Go to Sign In
                </button>
              </div>
            </section>
          ))}
        {activePage === 'admin' &&
          (isAdminUser(user) && user ? (
            <AdminDashboardPage adminEmail={user.email} />
          ) : (
            <section className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4">
              <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3">
                <h1 className="text-lg font-bold text-slate-950">
                  Admin Access Restricted
                </h1>
                <p className="text-sm text-slate-600">
                  Sign in with the verified admin account ({ADMIN_EMAIL}) to open the dashboard.
                </p>
                <button
                  type="button"
                  onClick={() => setActivePage('auth')}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors cursor-pointer"
                >
                  Go to Sign In
                </button>
              </div>
            </section>
          ))}
        {activePage === 'auth' && (
          <AuthPage
            initialNotice={authNotice}
            initialError={authError}
            onSignInSuccess={handleSignInSuccess}
            onSuppressAuthListener={handleSuppressAuthListener}
            onCancel={() => setActivePage('home')}
          />
        )}
      </main>

      <Footer onNavigate={setActivePage} />
    </div>
  );
}
