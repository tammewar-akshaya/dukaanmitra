import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { warmupServer } from './api.js';
import { clearCache } from './cache.js';
import Layout from './components/Layout.jsx';
import AuthPage from './pages/AuthPage.jsx';
import HistoryPage from './pages/HistoryPage.jsx';
import HomePage from './pages/HomePage.jsx';
import InventoryPage from './pages/InventoryPage.jsx';
import RunPage from './pages/RunPage.jsx';
import SuppliersPage from './pages/SuppliersPage.jsx';

function loadInitialUser() {
  try {
    const token = localStorage.getItem('dm_token');
    const raw = localStorage.getItem('dm_user');
    if (!token || !raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export default function App() {
  const [user, setUser] = useState(loadInitialUser);

  useEffect(() => {
    warmupServer();
  }, []);

  function handleAuthSuccess(userObj, token) {
    clearCache();
    localStorage.setItem('dm_token', token);
    localStorage.setItem('dm_user', JSON.stringify(userObj));
    setUser(userObj);
  }

  function handleLogout() {
    clearCache();
    localStorage.removeItem('dm_token');
    localStorage.removeItem('dm_user');
    setUser(null);
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={user ? <Navigate to="/" replace /> : <AuthPage onAuthSuccess={handleAuthSuccess} />}
        />
        <Route
          path="/*"
          element={
            user ? (
              <Layout user={user} onLogout={handleLogout}>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/runs/:id" element={<RunPage />} />
                  <Route path="/inventory" element={<InventoryPage />} />
                  <Route path="/suppliers" element={<SuppliersPage />} />
                  <Route path="/history" element={<HistoryPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Layout>
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
      </Routes>
    </BrowserRouter>
  );
}
