import { useState } from 'react';
import { AlertTriangle, ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { TickIcon } from './Stickers.jsx';

function isLowField(val, confidence) {
  return confidence === 'low' || val === null || val === undefined || val === '';
}

export default function ConfirmExtracted({
  initialData,
  goal,
  inputType,
  retries = 0,
  onCancel,
  onConfirm,
  submitting,
}) {
  const [data, setData] = useState(() => ({
    intent: initialData.intent || 'other',
    supplier: initialData.supplier ?? '',
    billDate: initialData.billDate ?? '',
    transcript: initialData.transcript ?? '',
    billTotal: initialData.billTotal ?? '',
    unclear: initialData.unclear || [],
    items: (initialData.items || []).map((item) => ({
      name: item.name ?? '',
      qty: item.qty ?? '',
      unit: item.unit ?? 'pcs',
      unitPrice: item.unitPrice ?? '',
      lineTotal: item.lineTotal ?? '',
      confidence: item.confidence || 'medium',
    })),
  }));

  function updateItem(index, field, value) {
    setData((prev) => {
      const next = [...prev.items];
      next[index] = { ...next[index], [field]: value };
      return { ...prev, items: next };
    });
  }

  function addItem() {
    setData((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        { name: '', qty: 1, unit: 'pcs', unitPrice: '', lineTotal: '', confidence: 'medium' },
      ],
    }));
  }

  function removeItem(index) {
    setData((prev) => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== index),
    }));
  }

  function toNumOrNull(v) {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function handleConfirmClick() {
    const cleaned = {
      intent: data.intent,
      supplier: data.supplier.trim() || null,
      billDate: data.billDate.trim() || null,
      transcript: data.transcript.trim() || null,
      billTotal: toNumOrNull(data.billTotal),
      unclear: data.unclear,
      items: data.items
        .filter((it) => it.name.trim() || it.qty !== '')
        .map((it) => ({
          name: it.name.trim() || null,
          qty: toNumOrNull(it.qty),
          unit: it.unit.trim() || null,
          unitPrice: toNumOrNull(it.unitPrice),
          lineTotal: toNumOrNull(it.lineTotal),
          confidence: it.confidence || 'medium',
        })),
    };
    onConfirm(cleaned);
  }

  const hasLowConfidence =
    data.unclear.length > 0 ||
    data.items.some((it) => it.confidence === 'low' || !it.name || it.qty === '');

  return (
    <div className="bg-white rounded-2xl border-2 border-black shadow-[0_3px_0_#111] p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
        <div>
          <h2 className="text-xl font-extrabold text-black">Here is what I understood</h2>
          <p className="text-sm text-neutral-600">
            Check and fix any dashed indigo fields below. Nothing runs until you tap Confirm.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="px-2.5 py-1 rounded-full bg-[#3730A3] text-white font-bold uppercase">
            {data.intent.replaceAll('_', ' ')}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-neutral-100 border border-neutral-300 text-black font-bold uppercase">
            {inputType}
          </span>
          {retries > 0 && (
            <span className="px-2.5 py-1 rounded-full bg-neutral-200 text-black font-bold">
              Retried {retries}x
            </span>
          )}
        </div>
      </div>

      {goal && (
        <div className="bg-neutral-100 border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-black">
          <span className="font-bold">Your Goal:</span> {goal}
        </div>
      )}

      {hasLowConfidence && (
        <div className="bg-neutral-50 border-2 border-dashed border-[#3730A3] rounded-xl p-3.5 flex gap-2.5 text-sm text-neutral-900">
          <AlertTriangle className="w-5 h-5 text-[#3730A3] shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-black">Please check highlighted fields</p>
            {data.unclear.length > 0 && (
              <ul className="list-disc list-inside mt-1 text-xs text-neutral-700 space-y-0.5">
                {data.unclear.map((u, idx) => (
                  <li key={idx}>{u}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-bold text-neutral-600 mb-1">Supplier</label>
          <input
            type="text"
            value={data.supplier}
            onChange={(e) => setData({ ...data, supplier: e.target.value })}
            placeholder="Supplier name (optional)"
            className={`w-full rounded-xl border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#3730A3] ${
              data.supplier === '' && (data.intent === 'stock_in' || data.intent === 'bill_check')
                ? 'bg-neutral-50 border-dashed border-[#3730A3] border-2'
                : 'border-neutral-300 bg-white'
            }`}
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-neutral-600 mb-1">Bill Date</label>
          <input
            type="text"
            value={data.billDate}
            onChange={(e) => setData({ ...data, billDate: e.target.value })}
            placeholder="YYYY-MM-DD (optional)"
            className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#3730A3]"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-neutral-600 mb-1">Bill Total (Rs)</label>
          <input
            type="number"
            step="0.01"
            value={data.billTotal}
            onChange={(e) => setData({ ...data, billTotal: e.target.value })}
            placeholder="Printed bill total"
            className={`w-full rounded-xl border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#3730A3] ${
              data.billTotal === '' && data.intent === 'bill_check'
                ? 'bg-neutral-50 border-dashed border-[#3730A3] border-2'
                : 'border-neutral-300 bg-white'
            }`}
          />
        </div>
      </div>

      <div>
        <label className="block text-xs font-bold text-neutral-600 mb-1">
          Voice Transcript / Notes
        </label>
        <textarea
          rows={2}
          value={data.transcript}
          onChange={(e) => setData({ ...data, transcript: e.target.value })}
          placeholder="Voice transcript or extra note..."
          className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#3730A3]"
        />
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-extrabold text-black">Items ({data.items.length})</h3>
          <button
            type="button"
            onClick={addItem}
            className="inline-flex items-center gap-1 text-xs font-bold text-[#3730A3] hover:bg-neutral-100 border border-[#3730A3] px-3 py-1.5 rounded-xl cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Item
          </button>
        </div>

        <div className="overflow-x-auto border border-neutral-200 rounded-xl">
          <table className="w-full text-sm">
            <thead className="bg-neutral-100 text-neutral-700 text-xs uppercase">
              <tr>
                <th className="px-2.5 py-2 text-left">Item Name</th>
                <th className="px-2 py-2 text-left w-20">Qty</th>
                <th className="px-2 py-2 text-left w-20">Unit</th>
                <th className="px-2 py-2 text-left w-24">Unit Price</th>
                <th className="px-2 py-2 text-left w-24">Line Total</th>
                <th className="px-2 py-2 text-center w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {data.items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-neutral-500 text-xs">
                    No line items detected. Add items manually if needed, or confirm with your transcript/goal.
                  </td>
                </tr>
              ) : (
                data.items.map((item, idx) => {
                  const rowLow = item.confidence === 'low';
                  return (
                    <tr key={idx} className={rowLow ? 'bg-neutral-100' : 'bg-white'}>
                      <td className="p-1.5">
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) => updateItem(idx, 'name', e.target.value)}
                          placeholder="Item name"
                          className={`w-full rounded-lg border px-2 py-1.5 text-sm ${
                            isLowField(item.name, item.confidence)
                              ? 'border-2 border-dashed border-[#3730A3] bg-white'
                              : 'border-neutral-300'
                          }`}
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="number"
                          step="0.01"
                          value={item.qty}
                          onChange={(e) => updateItem(idx, 'qty', e.target.value)}
                          placeholder="0"
                          className={`w-full rounded-lg border px-2 py-1.5 text-sm ${
                            isLowField(item.qty, item.confidence)
                              ? 'border-2 border-dashed border-[#3730A3] bg-white'
                              : 'border-neutral-300'
                          }`}
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="text"
                          value={item.unit}
                          onChange={(e) => updateItem(idx, 'unit', e.target.value)}
                          placeholder="kg/pcs"
                          className={`w-full rounded-lg border px-2 py-1.5 text-sm ${
                            isLowField(item.unit, item.confidence)
                              ? 'border-2 border-dashed border-[#3730A3] bg-white'
                              : 'border-neutral-300'
                          }`}
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="number"
                          step="0.01"
                          value={item.unitPrice}
                          onChange={(e) => updateItem(idx, 'unitPrice', e.target.value)}
                          placeholder="-"
                          className="w-full rounded-lg border border-neutral-300 px-2 py-1.5 text-sm"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="number"
                          step="0.01"
                          value={item.lineTotal}
                          onChange={(e) => updateItem(idx, 'lineTotal', e.target.value)}
                          placeholder="-"
                          className="w-full rounded-lg border border-neutral-300 px-2 py-1.5 text-sm"
                        />
                      </td>
                      <td className="p-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => removeItem(idx)}
                          className="text-neutral-400 hover:text-black p-1 cursor-pointer"
                          title="Remove item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-neutral-200 hover:bg-neutral-300 text-black font-bold cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back / Retake
        </button>

        <button
          type="button"
          onClick={handleConfirmClick}
          disabled={submitting}
          className="flex-1 inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#3730A3] hover:opacity-90 disabled:opacity-60 text-white font-bold text-base cursor-pointer"
        >
          <TickIcon className="w-5 h-5" />
          <span>{submitting ? 'Starting Assistant...' : 'Confirm & Run Assistant'}</span>
        </button>
      </div>
    </div>
  );
}
