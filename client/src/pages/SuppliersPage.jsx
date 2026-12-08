import { useEffect, useState } from 'react';
import { Edit3, Loader2, Plus } from 'lucide-react';
import { api, getErrorMessage } from '../api.js';

export default function SuppliersPage() {
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', email: '' });
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);

  async function loadSuppliers() {
    setLoading(true);
    try {
      const { data } = await api.get('/suppliers');
      setSuppliers(data.suppliers || []);
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load suppliers'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSuppliers();
  }, []);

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
      await loadSuppliers();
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
