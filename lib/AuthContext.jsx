import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { API_BASE, AUTH_TOKEN_KEY } from '@/lib/storeApi';

const AuthContext = createContext({
  session: null,
  user: null,
  profile: null,
  isAdmin: false,
  refreshSession: async () => null,
  applyAuthPayload: () => {},
  signIn: async () => null,
  signUp: async () => null,
  signOut: async () => {},
  isLoading: true,
});

function getStoredToken() {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(AUTH_TOKEN_KEY) || '';
}

function setStoredToken(token) {
  if (typeof window === 'undefined') return;
  if (token) window.localStorage.setItem(AUTH_TOKEN_KEY, token);
  else window.localStorage.removeItem(AUTH_TOKEN_KEY);
}

async function authFetch(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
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

  const applyAuthPayload = (payload, tokenOverride) => {
    const tokenToUse = tokenOverride || session?.access_token || getStoredToken();
    if (tokenToUse) setSession({ access_token: tokenToUse });
    setUser(payload?.user || null);
    setProfile(payload?.profile || null);
  };

  const refreshSession = async () => {
    const token = getStoredToken();
    if (!token) {
      setSession(null);
      setUser(null);
      setProfile(null);
      return null;
    }

    const payload = await authFetch('/api/auth/me', { token });
    applyAuthPayload(payload, token);
    return payload;
  };

  useEffect(() => {
    let ignore = false;
    const token = getStoredToken();
    if (!token) {
      setIsLoading(false);
      return;
    }

    (async () => {
      try {
        const payload = await authFetch('/api/auth/me', { token });
        if (ignore) return;
        applyAuthPayload(payload, token);
      } catch {
        if (!ignore) {
          setStoredToken('');
          setSession(null);
          setUser(null);
          setProfile(null);
        }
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
    setStoredToken(payload.token);
    applyAuthPayload(payload, payload.token);
    return payload;
  };

  const signUp = async ({ firstName, lastName, email, phone, password }) => {
    const payload = await authFetch('/api/auth/register', {
      method: 'POST',
      body: { firstName, lastName, email, phone, password },
    });
    setStoredToken(payload.token);
    applyAuthPayload(payload, payload.token);
    return payload;
  };

  const signOut = async () => {
    try {
      await authFetch('/api/auth/logout', { method: 'POST', token: getStoredToken() });
    } catch {
      // Ignore logout API errors; local signout still succeeds.
    }
    setStoredToken('');
    setSession(null);
    setUser(null);
    setProfile(null);
  };

  const isAdmin = useMemo(() => profile?.is_admin === true || user?.isAdmin === true, [profile, user]);

  return (
    <AuthContext.Provider value={{ session, user, profile, isAdmin, signIn, signUp, signOut, isLoading, refreshSession, applyAuthPayload }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
