import { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import { api, getToken, setToken } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(Boolean(getToken()));
  const [error, setError] = useState(null);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setBooting(false);
      return;
    }
    try {
      const res = await api.get('/auth/me');
      setUser(res.user);
    } catch {
      setUser(null);
      setToken(null);
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const off = window.addEventListener('rada:unauthorized', () => setUser(null));
    return off;
  }, [refresh]);

  const login = useCallback(async (email, password) => {
    setError(null);
    try {
      const res = await api.post('/auth/login', { email, password });
      setToken(res.token);
      setUser(res.user);
      return res.user;
    } catch (err) {
      setError(err.message);
      throw err;
    }
  }, []);

  const bootstrap = useCallback(async (email, password, fullName) => {
    setError(null);
    try {
      const res = await api.post('/auth/bootstrap', { email, password, full_name: fullName });
      setToken(res.token);
      setUser(res.user);
      return res.user;
    } catch (err) {
      setError(err.message);
      throw err;
    }
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, booting, error, login, logout, refresh, bootstrap, setError }),
    [user, booting, error, login, logout, refresh, bootstrap]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
