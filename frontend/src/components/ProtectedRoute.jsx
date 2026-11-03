import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
export default function ProtectedRoute() { const location = useLocation(); const { user, loading } = useAuth(); if (loading) return <div className="loading-screen">Loading your board...</div>; return user ? <Outlet /> : <Navigate to={`/login?redirect=${encodeURIComponent(location.pathname)}`} replace />; }
