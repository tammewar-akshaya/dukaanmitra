import axios from 'axios';

export const API_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:5001').replace(/\/+$/, '');

export const api = axios.create({
  baseURL: `${API_BASE}/api`,
  timeout: 15000,
});

// Fire-and-forget backend wake-up ping so Render cold starts begin immediately on app load.
export function warmupServer() {
  fetch(`${API_BASE}/health`, { method: 'GET', cache: 'no-store' }).catch(() => {});
}

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('dm_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err?.response?.status === 401 && localStorage.getItem('dm_token')) {
      const path = window.location.pathname;
      if (path !== '/login') {
        localStorage.removeItem('dm_token');
        localStorage.removeItem('dm_user');
        window.location.href = '/login';
      }
    }
    return Promise.reject(err);
  }
);

export function getErrorMessage(err, fallback = 'Something went wrong') {
  return err?.response?.data?.error || err?.message || fallback;
}
