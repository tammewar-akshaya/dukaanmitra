import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { api } from '../api.js';
import { ShopAwning } from './Stickers.jsx';

const NAV_ITEMS = [
  { to: '/', label: 'Home' },
  { to: '/inventory', label: 'Stock' },
  { to: '/suppliers', label: 'Suppliers' },
  { to: '/history', label: 'History' },
];

export default function Layout({ user, onLogout, children }) {
  const location = useLocation();
  const navigate = useNavigate();

  async function handleLogout() {
    try {
      await api.post('/auth/logout');
    } catch {
      // Stateless JWT logout
    }
    onLogout();
    navigate('/login');
  }

  return (
    <div className="min-h-screen flex flex-col bg-neutral-100 text-neutral-950">
      <header className="sticky top-0 z-20 bg-neutral-100/95 backdrop-blur-xs">
        <ShopAwning />
        <div className="max-w-md sm:max-w-2xl mx-auto px-4 pt-3 pb-2 flex items-center justify-between gap-3">
          <Link to="/" className="text-2xl font-extrabold tracking-tight text-black">
            DukaanMitra
          </Link>

          <nav className="hidden sm:flex items-center gap-1 bg-white border border-neutral-200 rounded-xl px-1.5 py-1">
            {NAV_ITEMS.map((item) => {
              const active =
                item.to === '/'
                  ? location.pathname === '/'
                  : location.pathname.startsWith(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`px-3 py-1 rounded-lg text-sm font-semibold transition ${
                    active ? 'bg-[#3730A3] text-white' : 'text-neutral-600 hover:text-black'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <span className="text-xs text-neutral-600 truncate max-w-[110px]">
              {user?.name || user?.email}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 bg-white hover:bg-neutral-200 border border-neutral-300 text-neutral-900 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer"
              title="Logout"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-md sm:max-w-2xl w-full mx-auto px-4 py-3 pb-24 sm:pb-10">
        {children}
      </main>

      {/* Floating mobile bottom navigation matching the screenshot */}
      <div className="sm:hidden fixed bottom-3 inset-x-4 z-20">
        <nav className="max-w-md mx-auto bg-white border border-neutral-200 rounded-2xl shadow-sm grid grid-cols-4 px-2 py-2.5">
          {NAV_ITEMS.map((item) => {
            const active =
              item.to === '/'
                ? location.pathname === '/'
                : location.pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`text-center text-xs font-semibold py-1 rounded-xl transition ${
                  active ? 'text-[#3730A3] font-bold' : 'text-neutral-500 hover:text-black'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
