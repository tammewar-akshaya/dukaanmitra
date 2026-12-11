import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Loader2 } from 'lucide-react';
import { api, getErrorMessage } from '../api.js';
import { getCached, setCached } from '../cache.js';

export default function HistoryPage() {
  const cachedRuns = getCached('runs');
  const [runs, setRuns] = useState(cachedRuns || []);
  const [loading, setLoading] = useState(!cachedRuns);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data } = await api.get('/runs');
        if (cancelled) return;
        const next = data.runs || [];
        setCached('runs', next);
        setRuns(next);
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err, 'Failed to load run history'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-extrabold text-black">Run History</h1>
        <p className="text-sm text-neutral-600">Past bills, voice orders, and agent traces</p>
      </div>

      {error && (
        <div className="bg-white border-2 border-black text-black rounded-xl p-3 text-sm font-medium">
          {error}
        </div>
      )}

      <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden">
        {loading ? (
          <div className="p-8 flex justify-center text-neutral-600 gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-[#3730A3]" /> Loading runs...
          </div>
        ) : runs.length === 0 ? (
          <div className="p-8 text-center text-neutral-500 text-sm">
            No runs yet. Scan a bill or speak from Home.
          </div>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {runs.map((run) => (
              <li key={run.id}>
                <Link
                  to={`/runs/${run.id}`}
                  className="px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-neutral-50 transition"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-neutral-100 border border-neutral-300 text-[#3730A3] text-[11px] font-bold uppercase">
                        {run.input_type}
                      </span>
                      <span className="text-xs text-neutral-500">
                        {new Date(run.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="font-bold text-black truncate mt-1">
                      {run.goal || run.result || 'DukaanMitra Run'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-neutral-200 text-black">
                      {run.status.replaceAll('_', ' ')}
                    </span>
                    <ChevronRight className="w-4 h-4 text-neutral-400" />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
