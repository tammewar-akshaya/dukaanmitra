import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Edit3, Loader2, Mail, Plus } from 'lucide-react';
import { api, getErrorMessage } from '../api.js';
import { getCached, setCached } from '../cache.js';

export default function SuppliersPage() {
  const cachedSuppliers = getCached('suppliers');
  const cachedGmail = getCached('gmailStatus');
  const [searchParams, setSearchParams] = useSearchParams();
  const [suppliers, setSuppliers] = useState(cachedSuppliers || []);
  const [loading, setLoading] = useState(!cachedSuppliers);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', email: '' });
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);

  const [gmailStatus, setGmailStatus] = useState(cachedGmail || { connected: false, googleEmail: null });
  const [gmailLoading, setGmailLoading] = useState(!cachedGmail);
  const [gmailBusy, setGmailBusy] = useState(false);
  const [gmailNotice, setGmailNotice] = useState('');

  async function loadPageData() {
    if (!getCached('suppliers')) setLoading(true);
    if (!getCached('gmailStatus')) setGmailLoading(true);
    try {
      const [supRes, gmailRes] = await Promise.all([
        api.get('/suppliers'),
        api.get('/google/status').catch(() => ({ data: { connected: false, googleEmail: null } })),
      ]);
      const nextSups = supRes.data.suppliers || [];
      const nextGmail = gmailRes.data || { connected: false, googleEmail: null };
      setCached('suppliers', nextSups);
      setCached('gmailStatus', nextGmail);
      setSuppliers(nextSups);
      setGmailStatus(nextGmail);
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load suppliers'));
    } finally {
      setLoading(false);
      setGmailLoading(false);
    }
  }

  useEffect(() => {
    const gmailParam = searchParams.get('gmail');
    const reasonParam = searchParams.get('reason');
    if (gmailParam === 'connected') {
      setGmailNotice('Gmail account connected. Reorder emails will now be sent from your Gmail.');
      setSearchParams({}, { replace: true });
    } else if (gmailParam === 'error') {
      setError(reasonParam ? `Gmail connection failed: ${reasonParam}` : 'Gmail connection failed.');
      setSearchParams({}, { replace: true });
    }
    loadPageData();
  }, []);

  async function handleConnectGmail() {
    setGmailBusy(true);
    setError('');
    try {
      const { data } = await api.get('/google/connect', {
        params: { clientUrl: window.location.origin },
      });
      if (!data?.url) throw new Error('Did not receive Google OAuth URL');
      window.location.href = data.url;
    } catch (err) {
      setError(getErrorMessage(err, 'Could not start Gmail connection'));
      setGmailBusy(false);
    }
  }

  async function handleDisconnectGmail() {
    setGmailBusy(true);
    setError('');
    setGmailNotice('');
    try {
      await api.post('/google/disconnect');
      const cleared = { connected: false, googleEmail: null };
      setCached('gmailStatus', cleared);
      setGmailStatus(cleared);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not disconnect Gmail'));
    } finally {
      setGmailBusy(false);
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      if (editingId) {
        await api.put(`/suppliers/${editingId}`, form);
      } else {
        await api.post('/suppliers', form);
      }
      setForm({ name: '', email: '' });
      setEditingId(null);
      await loadPageData();
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save supplier'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-extrabold text-black">Suppliers</h1>
        <p className="text-sm text-neutral-600">Wholesalers and distributors you order stock from</p>
      </div>

      {/* Gmail OAuth Connection Card */}
      <div className="bg-white rounded-2xl border-2 border-black shadow-[0_3px_0_#111] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-neutral-100 border border-neutral-300 flex items-center justify-center shrink-0">
              <Mail className="w-5 h-5 text-[#3730A3]" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-black">Gmail Connection</h2>
              {gmailLoading ? (
                <p className="text-xs text-neutral-500">Checking Gmail status...</p>
              ) : gmailStatus.connected ? (
                <span className="inline-block mt-0.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#3730A3] text-white">
                  Connected: {gmailStatus.googleEmail || 'Gmail linked'}
                </span>
              ) : (
                <p className="text-xs text-neutral-600">
                  Connect your Gmail so reorder emails are sent from your shop email.
                </p>
              )}
            </div>
          </div>

          {!gmailLoading &&
            (gmailStatus.connected ? (
              <button
                type="button"
                onClick={handleDisconnectGmail}
                disabled={gmailBusy}
                className="px-4 py-2 rounded-xl bg-neutral-200 hover:bg-neutral-300 disabled:opacity-60 text-black text-xs font-bold cursor-pointer"
              >
                {gmailBusy ? 'Disconnecting...' : 'Disconnect'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConnectGmail}
                disabled={gmailBusy}
                className="px-4 py-2 rounded-xl bg-[#3730A3] hover:opacity-90 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {gmailBusy ? 'Opening Google...' : 'Connect Gmail'}
              </button>
            ))}
        </div>

        {gmailNotice && (
          <div className="bg-neutral-100 border border-neutral-300 rounded-xl px-3 py-2 text-xs font-semibold text-black">
            {gmailNotice}
          </div>
        )}
      </div>

      {error && (
        <div className="bg-white border-2 border-black text-black rounded-xl p-3 text-sm font-medium">
          {error}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-3"
      >
        <h2 className="text-sm font-bold text-black">
          {editingId ? 'Edit Supplier' : 'Add Supplier'}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            type="text"
            required
            placeholder="Supplier name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="rounded-xl border border-neutral-300 px-3 py-2 text-sm"
          />
          <input
            type="email"
            required
            placeholder="Supplier order email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="rounded-xl border border-neutral-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 bg-[#3730A3] hover:opacity-90 text-white text-sm font-bold px-4 py-2 rounded-xl cursor-pointer"
          >
            <Plus className="w-4 h-4" /> {editingId ? 'Update Supplier' : 'Add Supplier'}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setForm({ name: '', email: '' });
              }}
              className="text-sm font-semibold text-neutral-600 px-3 py-2 cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden">
        {loading ? (
          <div className="p-8 flex justify-center text-neutral-600 gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-[#3730A3]" /> Loading suppliers...
          </div>
        ) : suppliers.length === 0 ? (
          <div className="p-8 text-center text-neutral-500 text-sm">No suppliers added yet.</div>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {suppliers.map((sup) => (
              <li key={sup.id} className="px-4 py-3.5 flex items-center justify-between gap-3">
                <div>
                  <p className="font-bold text-black">{sup.name}</p>
                  <p className="text-xs text-neutral-500">{sup.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(sup.id);
                    setForm({ name: sup.name, email: sup.email });
                  }}
                  className="text-neutral-500 hover:text-[#3730A3] p-1.5 cursor-pointer"
                  title="Edit supplier"
                >
                  <Edit3 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
