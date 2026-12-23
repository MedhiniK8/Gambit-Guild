import { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../services/api';

const AuthContext = createContext(null);
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null); const [loading, setLoading] = useState(true);
  useEffect(() => { if (localStorage.getItem('gambit_token')) api.get('/user/profile').then(({ user: profile }) => setUser(profile)).catch(() => localStorage.removeItem('gambit_token')).finally(() => setLoading(false)); else setLoading(false); }, []);
  const login = async (email, password) => { const result = await api.post('/auth/login', { email, password }); localStorage.setItem('gambit_token', result.token); setUser(result.user); return result; };
  const updateSession = ({ token, user: nextUser }) => { if (token) localStorage.setItem('gambit_token', token); if (nextUser) setUser(nextUser); };
  const logout = () => { localStorage.removeItem('gambit_token'); setUser(null); };
  return <AuthContext.Provider value={{ user, setUser, loading, login, updateSession, logout }}>{children}</AuthContext.Provider>;
}
export const useAuth = () => useContext(AuthContext);
