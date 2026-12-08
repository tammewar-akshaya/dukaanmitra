import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, getErrorMessage } from '../api.js';
import { ShopAwning } from '../components/Stickers.jsx';

export default function AuthPage({ onAuthSuccess }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/auth/login' : '/auth/register';
      const body =
        mode === 'login'
          ? { email: email.trim(), password }
          : { name: name.trim(), email: email.trim(), password };
      const { data } = await api.post(endpoint, body);
      onAuthSuccess(data.user, data.token);
      navigate('/');
    } catch (err) {
      setError(getErrorMessage(err, 'Authentication failed'));
    } finally {
      setLoading(false);
    }
  }

  function fillDemo() {
    setMode('login');
    setEmail('raju@kirana.in');
    setPassword('demo1234');
    setError('');
  }

  return (
    <div className="min-h-screen bg-neutral-100 flex flex-col">
      <ShopAwning />
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border-2 border-black shadow-[0_3px_0_#111] p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-1">
            <h1 className="text-2xl font-extrabold text-black">DukaanMitra</h1>
            <p className="text-sm text-neutral-600">
              Voice &amp; Bill Photo Stock Assistant for Kirana Shops
            </p>
          </div>

          <div className="grid grid-cols-2 bg-neutral-100 p-1 rounded-xl border border-neutral-200">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`py-2 text-sm font-bold rounded-lg cursor-pointer transition ${
                mode === 'login' ? 'bg-[#3730A3] text-white' : 'text-neutral-600'
              }`}
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`py-2 text-sm font-bold rounded-lg cursor-pointer transition ${
                mode === 'register' ? 'bg-[#3730A3] text-white' : 'text-neutral-600'
              }`}
            >
              Register
            </button>
          </div>

          {error && (
            <div className="bg-neutral-100 border-2 border-black text-black text-sm font-medium rounded-xl px-3.5 py-2.5">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label
                  htmlFor="register-name"
                  className="block text-xs font-bold text-neutral-700 mb-1"
                >
                  Shop / Owner Name
                </label>
                <input
                  id="register-name"
                  name="name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Raju Kirana Store"
                  className="w-full rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#3730A3]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@kirana.in"
                className="w-full rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#3730A3]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-neutral-700 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#3730A3]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#3730A3] hover:opacity-90 disabled:opacity-60 text-white font-bold py-3 rounded-xl text-base cursor-pointer transition"
            >
              {loading ? 'Please wait...' : mode === 'login' ? 'Login to Shop' : 'Create Shop Account'}
            </button>
          </form>

          <div className="pt-2 border-t border-neutral-200 text-center">
            <button
              type="button"
              onClick={fillDemo}
              className="text-xs font-bold text-[#3730A3] underline cursor-pointer"
            >
              Use Demo Shop (raju@kirana.in / demo1234)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
