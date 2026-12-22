import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { API_BASE } from '@/lib/storeApi';

const CSRF_COOKIE_NAME = 'mobi_luks_csrf';
const CSRF_HEADER_NAME = 'X-CSRF-Token';

const AuthContext = createContext({
  session: null,
  user: null,
  profile: null,
  isAdmin: false,
  refreshSession: async () => null,
  applyAuthPayload: () => {},
  signIn: async () => null,
  signUp: async () => null,
  confirmSignUp: async () => null,
  signOut: async () => {},
  isLoading: true,
});

async function authFetch(path, { method = 'GET', body } = {}) {
  const normalizedMethod = String(method || 'GET').toUpperCase();
  const headers = { 'Content-Type': 'application/json' };
  const csrfToken = typeof document !== 'undefined'
    ? decodeURIComponent(
        (document.cookie
          .split(';')
          .map((chunk) => chunk.trim())
          .find((chunk) => chunk.startsWith(`${CSRF_COOKIE_NAME}=`))
          ?.slice(CSRF_COOKIE_NAME.length + 1)) || '',
      )
    : '';

  if (csrfToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(normalizedMethod)) {
    headers[CSRF_HEADER_NAME] = csrfToken;
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method: normalizedMethod,
    headers,
    credentials: 'include',
    body: body ? JSON.stringify(body) : undefined,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Auth request failed');
  }

  return payload;
}

export const AuthProvider = ({ children }) => {
  const [session, setSession] = useState(null);
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  const applyAuthPayload = (payload) => {
    const nextUser = payload?.user || null;
    setSession(nextUser ? { authenticated: true } : null);
    setUser(nextUser);
    setProfile(payload?.profile || null);
  };

  const clearAuthState = () => {
    setSession(null);
    setUser(null);
    setProfile(null);
  };

  const refreshSession = async () => {
    try {
      const payload = await authFetch('/api/auth/me');
      applyAuthPayload(payload);
      return payload;
    } catch {
      clearAuthState();
      return null;
    }
  };

  useEffect(() => {
    let ignore = false;

    (async () => {
      try {
        const payload = await authFetch('/api/auth/me');
        if (!ignore) applyAuthPayload(payload);
      } catch {
        if (!ignore) clearAuthState();
      } finally {
        if (!ignore) setIsLoading(false);
      }
    })();

    return () => {
      ignore = true;
    };
  }, []);

  const signIn = async (phone, password) => {
    const payload = await authFetch('/api/auth/login', {
      method: 'POST',
      body: { phone, password },
    });
    applyAuthPayload(payload);
    return payload;
  };

  // Крок 1: сервер перевіряє дані й надсилає код на email. Акаунт ще не створено, тому сесію не чіпаємо.
  const signUp = async ({ firstName, lastName, email, phone, password }) => {
    return authFetch('/api/auth/register', {
      method: 'POST',
      body: { firstName, lastName, email, phone, password },
    });
  };

  // Крок 2: підтвердження коду з email — лише тут з'являється акаунт і сесія.
  const confirmSignUp = async ({ email, code }) => {
    const payload = await authFetch('/api/auth/register/verify', {
      method: 'POST',
      body: { email, code },
    });
    applyAuthPayload(payload);
    return payload;
  };

  const signOut = async () => {
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout API errors; local signout still succeeds.
    }
    clearAuthState();
  };

  const isAdmin = useMemo(() => profile?.is_admin === true, [profile]);

  return (
    <AuthContext.Provider value={{ session, user, profile, isAdmin, signIn, signUp, confirmSignUp, signOut, isLoading, refreshSession, applyAuthPayload }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
