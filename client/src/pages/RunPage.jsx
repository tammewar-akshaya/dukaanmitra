import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { api, getErrorMessage } from '../api.js';
import { setCached } from '../cache.js';
import ApprovalCard from '../components/ApprovalCard.jsx';

const RUN_STATUS_STYLE = {
  queued: 'bg-neutral-200 text-neutral-800',
  running: 'bg-[#3730A3] text-white',
  waiting_for_user: 'bg-neutral-900 text-white',
  waiting_for_approval: 'bg-[#3730A3] text-white',
  completed: 'bg-black text-white',
  failed: 'bg-black text-white',
};

const STEP_STATUS_BADGE = {
  running: 'bg-[#3730A3] text-white',
  done: 'bg-neutral-200 text-black',
  retrying: 'bg-neutral-300 text-black',
  waiting: 'bg-neutral-800 text-white',
  failed: 'bg-black text-white',
};

export default function RunPage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [answerText, setAnswerText] = useState('');
  const [answering, setAnswering] = useState(false);
  const [actionError, setActionError] = useState('');

  const fetchRun = useCallback(async (signal) => {
    try {
      const res = await api.get(`/runs/${id}`, { signal });
      setData(res.data);
      setError('');
      return res.data;
    } catch (err) {
      if (err?.code === 'ERR_CANCELED') return null;
      setError(getErrorMessage(err, 'Failed to load run details'));
      return null;
    } finally {
      setLoading(false);
    }
  }, [id]);

  // Initial fetch on mount / id change.
  useEffect(() => {
    const controller = new AbortController();
    fetchRun(controller.signal);
    return () => controller.abort();
  }, [fetchRun]);

  // Sequential polling while queued or running; restarts automatically after ask_user answers.
  const runStatus = data?.run?.status;
  useEffect(() => {
    if (runStatus !== 'queued' && runStatus !== 'running') return undefined;
    let cancelled = false;
    let timerId = null;
    const controller = new AbortController();

    async function tick() {
      await fetchRun(controller.signal);
      if (!cancelled) {
        timerId = setTimeout(tick, 1500);
      }
    }

    timerId = setTimeout(tick, 1500);
    return () => {
      cancelled = true;
      controller.abort();
      if (timerId) clearTimeout(timerId);
    };
  }, [runStatus, fetchRun]);

  async function handleAnswerSubmit(e) {
    e.preventDefault();
    if (!answerText.trim()) return;
    setAnswering(true);
    setActionError('');
    try {
      await api.post(`/runs/${id}/answer`, { answer: answerText.trim() });
      setAnswerText('');
      await fetchRun();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to submit answer'));
    } finally {
      setAnswering(false);
    }
  }

  async function handleApprove(actionId) {
    setActionError('');
    try {
      await api.post(`/actions/${actionId}/approve`);
      setCached('inventory', null);
      await fetchRun();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Approval failed'));
      await fetchRun();
    }
  }

  async function handleReject(actionId) {
    setActionError('');
    try {
      await api.post(`/actions/${actionId}/reject`);
      await fetchRun();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Rejection failed'));
      await fetchRun();
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-neutral-700 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-[#3730A3]" />
        <span>Loading...</span>
      </div>
    );
  }

  if (error || !data?.run) {
    return (
      <div className="bg-white border-2 border-black rounded-2xl p-6 text-center space-y-3">
        <p className="text-black font-bold">{error || 'Run not found'}</p>
        <Link to="/" className="inline-flex items-center gap-1 text-sm font-bold text-[#3730A3]">
          <ArrowLeft className="w-4 h-4" /> Back to Home
        </Link>
      </div>
    );
  }

  const { run, steps, actions } = data;
  const extracted = run.extracted || {};
  const planSteps = steps.filter((s) => s.kind === 'plan' && Array.isArray(s.input?.steps));
  const latestPlan = planSteps.length ? planSteps[planSteps.length - 1].input.steps : [];
  const isLive = run.status === 'queued' || run.status === 'running';

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          to="/"
          className="inline-flex items-center gap-1 text-xs font-bold text-[#3730A3] hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Home
        </Link>

        <div className="flex items-center gap-2">
          {isLive && <Loader2 className="w-4 h-4 animate-spin text-[#3730A3]" />}
          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${
              RUN_STATUS_STYLE[run.status] || 'bg-neutral-200 text-neutral-800'
            }`}
          >
            {run.status.replaceAll('_', ' ')}
          </span>
        </div>
      </div>

      {actionError && (
        <div className="bg-white border-2 border-black rounded-2xl p-3.5 text-sm font-medium text-black">
          {actionError}
        </div>
      )}

      {/* Clarifying Question */}
      {run.status === 'waiting_for_user' && run.pending_question && (
        <div className="bg-white border-2 border-[#3730A3] rounded-2xl p-5 space-y-3">
          <h2 className="text-lg font-extrabold text-black">Quick question</h2>
          <p className="text-sm text-neutral-800">{run.pending_question}</p>
          <form onSubmit={handleAnswerSubmit} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              required
              value={answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              placeholder="Type your answer..."
              className="flex-1 rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#3730A3]"
            />
            <button
              type="submit"
              disabled={answering || !answerText.trim()}
              className="px-5 py-2.5 rounded-xl bg-[#3730A3] hover:opacity-90 disabled:opacity-60 text-white font-bold text-sm cursor-pointer"
            >
              {answering ? 'Sending...' : 'Send Answer'}
            </button>
          </form>
        </div>
      )}

      {/* Approval Cards ("Your order is ready") */}
      {actions.map((action) => (
        <ApprovalCard
          key={action.id}
          action={action}
          onApprove={handleApprove}
          onReject={handleReject}
        />
      ))}

      {/* What I did (Numbered Plan) */}
      {latestPlan.length > 0 && (
        <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs p-5 space-y-2.5">
          <h2 className="font-extrabold text-black text-base">What I did</h2>
          <ol className="space-y-1.5 text-sm text-neutral-700">
            {latestPlan.map((stepText, idx) => (
              <li key={idx}>
                {idx + 1}. {stepText}
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Summary */}
      {run.result && (
        <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-1">
          <p className="text-xs font-bold uppercase text-neutral-500">Summary</p>
          <p className="text-sm text-black whitespace-pre-line">{run.result}</p>
        </div>
      )}

      {/* Confirmed Input Data */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-2.5">
        <h2 className="font-bold text-black text-xs uppercase tracking-wide">Confirmed Input</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
          <div>
            <span className="text-xs text-neutral-500 block">Supplier</span>
            <span className="font-semibold text-black">{extracted.supplier || '—'}</span>
          </div>
          <div>
            <span className="text-xs text-neutral-500 block">Bill Date</span>
            <span className="font-semibold text-black">{extracted.billDate || '—'}</span>
          </div>
          <div>
            <span className="text-xs text-neutral-500 block">Bill Total</span>
            <span className="font-semibold text-black">
              {extracted.billTotal != null ? `Rs ${extracted.billTotal}` : '—'}
            </span>
          </div>
          <div>
            <span className="text-xs text-neutral-500 block">Items</span>
            <span className="font-semibold text-black">{extracted.items?.length || 0}</span>
          </div>
        </div>
        {extracted.transcript && (
          <p className="text-xs bg-neutral-100 rounded-xl p-2.5 text-neutral-800">
            <span className="font-bold">Transcript:</span> {extracted.transcript}
          </p>
        )}
      </div>

      {/* Live Trace Timeline */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-black text-xs uppercase tracking-wide">
            Live Trace ({steps.length})
          </h2>
          {isLive && <span className="text-xs text-[#3730A3] font-semibold">Updating...</span>}
        </div>

        {steps.length === 0 ? (
          <p className="text-sm text-neutral-500">Waiting for assistant...</p>
        ) : (
          <div className="space-y-2">
            {steps.map((step) => {
              const isRetry = step.kind === 'retry';
              return (
                <div
                  key={step.id}
                  className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                    isRetry
                      ? 'bg-neutral-50 border-dashed border-[#3730A3]'
                      : step.status === 'failed'
                        ? 'bg-neutral-100 border-black'
                        : 'bg-neutral-50 border-neutral-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-black">
                      <span className="uppercase text-[11px] text-neutral-500">{step.kind}</span>
                      {step.tool && (
                        <code className="bg-white px-2 py-0.5 rounded border border-neutral-200 text-[#3730A3]">
                          {step.tool}
                        </code>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        STEP_STATUS_BADGE[step.status] || 'bg-neutral-200 text-black'
                      }`}
                    >
                      {step.status}
                    </span>
                  </div>

                  {step.input && (
                    <details className="text-neutral-600">
                      <summary className="cursor-pointer font-medium hover:text-black">Input</summary>
                      <pre className="mt-1 bg-white p-2 rounded border border-neutral-200 overflow-x-auto text-[11px]">
                        {JSON.stringify(step.input, null, 2)}
                      </pre>
                    </details>
                  )}

                  {step.observation && (
                    <details className="text-neutral-600" open={step.status === 'failed' || isRetry}>
                      <summary className="cursor-pointer font-medium hover:text-black">
                        Observation
                      </summary>
                      <pre className="mt-1 bg-white p-2 rounded border border-neutral-200 overflow-x-auto text-[11px]">
                        {JSON.stringify(step.observation, null, 2)}
                      </pre>
                    </details>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
