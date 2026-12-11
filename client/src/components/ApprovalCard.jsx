import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CrossIcon, TickIcon } from './Stickers.jsx';

const STATUS_BADGES = {
  pending: 'bg-neutral-200 text-neutral-900',
  processing: 'bg-neutral-300 text-neutral-900',
  approved: 'bg-[#3730A3] text-white',
  sent: 'bg-[#3730A3] text-white',
  rejected: 'bg-neutral-200 text-neutral-600',
  failed: 'bg-black text-white',
  unknown: 'bg-neutral-800 text-white',
};

export default function ApprovalCard({ action, onApprove, onReject }) {
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const isStock = action.type === 'stock_update';
  const isSale = action.type === 'sale';
  const isInventoryDelta = isStock || isSale;
  const payload = action.payload || {};
  const isPending = action.status === 'pending';
  const items = payload.items || [];
  const lowAfterSale = isSale && Array.isArray(payload.applied)
    ? payload.applied.filter((row) => row.isLow)
    : [];

  async function handleApprove() {
    if (busy || !isPending) return;
    setBusy(true);
    try {
      await onApprove(action.id);
    } finally {
      setBusy(false);
    }
  }

  async function handleReject() {
    if (busy || !isPending) return;
    setBusy(true);
    try {
      await onReject(action.id);
    } finally {
      setBusy(false);
    }
  }

  const headline =
    items.length === 1
      ? `${isSale ? 'Sold ' : ''}${items[0].qty} ${items[0].unit} ${items[0].name}`
      : isSale
        ? `Record sale of ${items.length} items`
        : isStock
          ? `Add ${items.length} items to stock`
          : `Order ${items.length} items`;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xl font-extrabold text-black">
          {isSale
            ? 'Your sale is ready'
            : isStock
              ? 'Your stock update is ready'
              : 'Your order is ready'}
        </h2>
        {!isPending && (
          <span
            className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase ${
              STATUS_BADGES[action.status] || 'bg-neutral-200 text-neutral-800'
            }`}
          >
            {action.status}
          </span>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs p-5 space-y-4">
        {isInventoryDelta ? (
          <div className="space-y-2.5">
            <p className="text-xs font-medium text-neutral-500">
              {isSale ? 'Sale stock reduction preview' : 'Stock update preview'}
            </p>
            <p className="text-lg font-extrabold text-black">{headline}</p>
            <div className="border border-neutral-200 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-neutral-50 text-xs text-neutral-600 uppercase">
                  <tr>
                    <th className="px-3 py-2 text-left">Item</th>
                    <th className="px-3 py-2 text-right">
                      {isSale ? 'Reduce Qty' : 'Add Qty'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {items.map((item, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-medium text-black">{item.name}</td>
                      <td className="px-3 py-2 text-right font-bold text-[#3730A3]">
                        {isSale ? '-' : '+'}
                        {item.qty} {item.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {Array.isArray(payload.applied) && payload.applied.length > 0 && (
              <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-3 text-xs text-neutral-900 space-y-1">
                <p className="font-bold text-black">Updated Inventory:</p>
                {payload.applied.map((row, idx) => (
                  <p key={idx}>
                    {row.name}: {row.previousQty} →{' '}
                    <span className="font-bold text-[#3730A3]">
                      {row.newQty} {row.unit}
                    </span>
                  </p>
                ))}
              </div>
            )}

            {lowAfterSale.length > 0 && (
              <div className="bg-neutral-50 border-2 border-dashed border-[#3730A3] rounded-xl p-3.5 space-y-2.5">
                <p className="text-xs font-extrabold text-black">
                  Low stock warning after sale:
                </p>
                <p className="text-xs text-neutral-700">
                  {lowAfterSale
                    .map((r) => `${r.name} (${r.newQty} ${r.unit} left)`)
                    .join(', ')}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const names = lowAfterSale.map((r) => r.name).join(', ');
                    navigate('/', {
                      state: {
                        preExtracted: {
                          inputType: 'text',
                          goal: `Order low stock items (${names}) from my supplier`,
                          extracted: {
                            intent: 'order_supplier',
                            supplier: null,
                            billDate: null,
                            transcript: `Order more ${names} from my supplier`,
                            items: lowAfterSale.map((r) => ({
                              name: r.name,
                              qty: Math.max(10, Number(r.reorderLevel || 10) * 2),
                              unit: r.unit,
                              unitPrice: null,
                              lineTotal: null,
                              confidence: 'low',
                            })),
                            billTotal: null,
                            unclear: ['Please confirm supplier and order quantities'],
                          },
                        },
                      },
                    });
                  }}
                  className="w-full sm:w-auto px-4 py-2 rounded-xl bg-[#3730A3] hover:opacity-90 text-white text-xs font-bold cursor-pointer"
                >
                  Order Low Stock from Supplier
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {payload.from && (
              <p className="text-xs font-medium text-neutral-500">From: {payload.from}</p>
            )}
            <p className="text-xs font-medium text-neutral-500">
              To: {payload.supplierName}
              {payload.supplierEmail ? ` (${payload.supplierEmail})` : ''}
            </p>
            <p className="text-lg font-extrabold text-black">{headline}</p>
            <p className="text-sm text-neutral-600 whitespace-pre-line">{payload.message}</p>

            {items.length > 1 && (
              <div className="border border-neutral-200 rounded-xl overflow-hidden mt-2">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-neutral-100">
                    {items.map((item, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-medium text-black">{item.name}</td>
                        <td className="px-3 py-2 text-right font-bold text-[#3730A3]">
                          {item.qty} {item.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {action.status === 'unknown' && (
          <div className="bg-neutral-100 border-2 border-[#3730A3] rounded-xl p-3 text-sm text-neutral-900">
            <p className="font-bold text-black">Delivery Status Unknown (Timed Out)</p>
            <p className="text-xs text-neutral-700 mt-0.5">
              {action.error_message ||
                'We did not auto-retry to avoid sending a duplicate order. Please call or check with the supplier before sending again.'}
            </p>
          </div>
        )}

        {action.status === 'failed' && action.error_message && (
          <div className="bg-neutral-100 border-2 border-black rounded-xl p-3 text-xs text-black">
            <span className="font-bold">Failed:</span> {action.error_message}
          </div>
        )}

        {isPending && (
          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              onClick={handleApprove}
              disabled={busy}
              className="inline-flex items-center justify-center gap-2 bg-[#3730A3] hover:opacity-90 disabled:opacity-60 text-white font-bold py-3 px-4 rounded-xl cursor-pointer transition"
            >
              <TickIcon className="w-5 h-5" />
              <span>{busy ? 'Working...' : 'Approve'}</span>
            </button>
            <button
              type="button"
              onClick={handleReject}
              disabled={busy}
              className="inline-flex items-center justify-center gap-2 bg-neutral-200 hover:bg-neutral-300 disabled:opacity-60 text-black font-bold py-3 px-4 rounded-xl cursor-pointer transition"
            >
              <CrossIcon className="w-5 h-5" />
              <span>Reject</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
