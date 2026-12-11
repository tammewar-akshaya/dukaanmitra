import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Edit3, Loader2, Plus } from 'lucide-react';
import { api, getErrorMessage } from '../api.js';
import { getCached, setCached } from '../cache.js';

export default function InventoryPage() {
  const cachedItems = getCached('inventory');
  const [items, setItems] = useState(cachedItems || []);
  const [loading, setLoading] = useState(!cachedItems);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', qty: '', unit: 'kg', reorder_level: '5' });
  const [editingId, setEditingId] = useState(null);
  const [sellingItem, setSellingItem] = useState(null);
  const [soldQty, setSoldQty] = useState('1');
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();

  async function loadItems() {
    if (!getCached('inventory')) setLoading(true);
    try {
      const { data } = await api.get('/inventory');
      const next = data.items || [];
      setCached('inventory', next);
      setItems(next);
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load inventory'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadItems();
  }, []);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: form.name,
        qty: Number(form.qty),
        unit: form.unit,
        reorder_level: Number(form.reorder_level),
      };
      if (editingId) {
        await api.put(`/inventory/${editingId}`, payload);
      } else {
        await api.post('/inventory', payload);
      }
      setForm({ name: '', qty: '', unit: 'kg', reorder_level: '5' });
      setEditingId(null);
      await loadItems();
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save item'));
    } finally {
      setSaving(false);
    }
  }

  function startEdit(item) {
    setEditingId(item.id);
    setForm({
      name: item.name,
      qty: String(item.qty),
      unit: item.unit,
      reorder_level: String(item.reorder_level),
    });
  }

  function startSale(item) {
    setSellingItem(item);
    setSoldQty('1');
  }

  function handleRecordSale(e) {
    e.preventDefault();
    if (!sellingItem) return;
    const qty = Number(soldQty);
    if (!(qty > 0)) return;
    // Open "Here is what I understood" screen before confirming & approving the sale.
    navigate('/', {
      state: {
        preExtracted: {
          inputType: 'text',
          goal: `Record sale of ${qty} ${sellingItem.unit} ${sellingItem.name}`,
          extracted: {
            intent: 'sale',
            supplier: null,
            billDate: null,
            transcript: `Sold ${qty} ${sellingItem.unit} ${sellingItem.name}`,
            items: [
              {
                name: sellingItem.name,
                qty,
                unit: sellingItem.unit,
                unitPrice: null,
                lineTotal: null,
                confidence: 'high',
              },
            ],
            billTotal: null,
            unclear: [],
          },
        },
      },
    });
  }

  const lowCount = items.filter((it) => Number(it.qty) <= Number(it.reorder_level)).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-black">Shop Stock</h1>
          <p className="text-sm text-neutral-600">
            {items.length} items ·{' '}
            <span className={lowCount > 0 ? 'text-[#3730A3] font-bold' : ''}>
              {lowCount} low stock
            </span>
          </p>
        </div>

        {lowCount > 0 && (
          <button
            type="button"
            onClick={() =>
              navigate('/', {
                state: {
                  goal: 'Check my low stock items and order them from my supplier',
                },
              })
            }
            className="bg-[#3730A3] hover:opacity-90 text-white text-sm font-bold px-4 py-2.5 rounded-xl cursor-pointer"
          >
            Order Low Stock
          </button>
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
          {editingId ? 'Edit Item' : 'Add New Stock Item'}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <input
            type="text"
            required
            placeholder="Item name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="rounded-xl border border-neutral-300 px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="0.01"
            min="0"
            required
            placeholder="Qty"
            value={form.qty}
            onChange={(e) => setForm({ ...form, qty: e.target.value })}
            className="rounded-xl border border-neutral-300 px-3 py-2 text-sm"
          />
          <input
            type="text"
            required
            placeholder="Unit (kg, pcs)"
            value={form.unit}
            onChange={(e) => setForm({ ...form, unit: e.target.value })}
            className="rounded-xl border border-neutral-300 px-3 py-2 text-sm"
          />
          <input
            type="number"
            step="0.01"
            min="0"
            required
            placeholder="Reorder level"
            value={form.reorder_level}
            onChange={(e) => setForm({ ...form, reorder_level: e.target.value })}
            className="rounded-xl border border-neutral-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 bg-[#3730A3] hover:opacity-90 text-white text-sm font-bold px-4 py-2 rounded-xl cursor-pointer"
          >
            <Plus className="w-4 h-4" /> {editingId ? 'Update Item' : 'Add Item'}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setForm({ name: '', qty: '', unit: 'kg', reorder_level: '5' });
              }}
              className="text-sm font-semibold text-neutral-600 px-3 py-2 cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      {sellingItem && (
        <form
          onSubmit={handleRecordSale}
          className="bg-white rounded-2xl border-2 border-black shadow-[0_3px_0_#111] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-black">
              Quick Sale: {sellingItem.name} (In stock: {sellingItem.qty} {sellingItem.unit})
            </h2>
            <button
              type="button"
              onClick={() => setSellingItem(null)}
              className="text-xs font-semibold text-neutral-500 hover:text-black cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={soldQty}
              onChange={(e) => setSoldQty(e.target.value)}
              placeholder={`Qty (${sellingItem.unit})`}
              className="flex-1 rounded-xl border border-neutral-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="bg-[#3730A3] hover:opacity-90 text-white text-sm font-bold px-5 py-2 rounded-xl cursor-pointer"
            >
              Review Sale
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden">
        {loading ? (
          <div className="p-8 flex justify-center text-neutral-600 gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-[#3730A3]" /> Loading stock...
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-neutral-500 text-sm">
            No items yet. Add items above or scan a supplier bill.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-xs text-neutral-600 uppercase">
                <tr>
                  <th className="px-4 py-3 text-left">Item</th>
                  <th className="px-4 py-3 text-right">In Stock</th>
                  <th className="px-4 py-3 text-right">Reorder At</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {items.map((item) => {
                  const isLow = Number(item.qty) <= Number(item.reorder_level);
                  return (
                    <tr key={item.id} className={isLow ? 'bg-neutral-100/70' : 'bg-white'}>
                      <td className="px-4 py-3 font-semibold text-black">{item.name}</td>
                      <td className="px-4 py-3 text-right font-bold text-black">
                        {item.qty} {item.unit}
                      </td>
                      <td className="px-4 py-3 text-right text-neutral-500">
                        {item.reorder_level} {item.unit}
                      </td>
                      <td className="px-4 py-3">
                        {isLow ? (
                          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-[#3730A3] text-white">
                            Low
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-neutral-200 text-neutral-800">
                            OK
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => startSale(item)}
                          className="inline-flex items-center px-2.5 py-1 rounded-lg border border-black text-xs font-bold text-black hover:bg-neutral-100 cursor-pointer"
                        >
                          - Sold
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(item)}
                          className="text-neutral-500 hover:text-[#3730A3] p-1 cursor-pointer align-middle"
                          title="Edit"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
