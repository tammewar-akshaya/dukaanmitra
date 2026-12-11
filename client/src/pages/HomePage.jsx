import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Loader2, Square } from 'lucide-react';
import { api, getErrorMessage } from '../api.js';
import { getCached, setCached } from '../cache.js';
import ConfirmExtracted from '../components/ConfirmExtracted.jsx';
import {
  BillCameraSticker,
  KeyboardPencilSticker,
  MicSticker,
} from '../components/Stickers.jsx';
import { ensureGeminiAudioFile, pickRecorderMimeType } from '../utils/audio.js';

const MAX_BYTES = 8 * 1024 * 1024;
const QUICK_GOALS = [
  'Add this supplier bill to my stock and check if the total is correct',
  'Order low stock items from my supplier',
];

export default function HomePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);
  const textInputRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);

  const [goal, setGoal] = useState(
    location.state?.preExtracted?.goal || location.state?.goal || ''
  );
  const [typedText, setTypedText] = useState('');
  const [recording, setRecording] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState('');
  const [extraction, setExtraction] = useState(location.state?.preExtracted || null);
  const [startingRun, setStartingRun] = useState(false);
  const [lowStockCount, setLowStockCount] = useState(() => {
    const cached = getCached('inventory');
    return cached
      ? cached.filter((it) => Number(it.qty) <= Number(it.reorder_level)).length
      : null;
  });

  useEffect(() => {
    let cancelled = false;
    api
      .get('/inventory')
      .then(({ data }) => {
        if (cancelled) return;
        const items = data.items || [];
        setCached('inventory', items);
        const low = items.filter(
          (it) => Number(it.qty) <= Number(it.reorder_level)
        ).length;
        setLowStockCount(low);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function runExtract({ file = null, text = '' }) {
    setError('');
    setExtracting(true);
    try {
      const form = new FormData();
      if (file) {
        if (file.size > MAX_BYTES) {
          throw new Error('File is bigger than 8 MB. Please pick a smaller image or PDF.');
        }
        form.append('file', file);
      }
      if (text.trim()) form.append('text', text.trim());
      if (goal.trim()) form.append('goal', goal.trim());

      const { data } = await api.post('/extract', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60000,
      });
      setExtraction(data);
    } catch (err) {
      const msg = getErrorMessage(err, 'Could not read your input.');
      setError(msg);
      // Automatically focus "Type instead" when recognition fails.
      setTimeout(() => textInputRef.current?.focus(), 50);
    } finally {
      setExtracting(false);
    }
  }

  function handleFileSelected(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    runExtract({ file });
  }

  async function startRecording() {
    setError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone is not supported in this browser. Please type instead.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickRecorderMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        try {
          const rawBlob = new Blob(chunksRef.current, {
            type: recorder.mimeType || 'audio/webm',
          });
          if (rawBlob.size < 500) {
            setError('Audio was empty. Please speak clearly or type instead.');
            setTimeout(() => textInputRef.current?.focus(), 50);
            return;
          }
          setExtracting(true);
          const wavOrAcceptedFile = await ensureGeminiAudioFile(rawBlob);
          await runExtract({ file: wavOrAcceptedFile });
        } catch (err) {
          setExtracting(false);
          setError(err?.message || 'Could not process voice recording.');
          setTimeout(() => textInputRef.current?.focus(), 50);
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (err) {
      setError(err?.message || 'Microphone access denied. Please type instead.');
      setTimeout(() => textInputRef.current?.focus(), 50);
    }
  }

  function stopRecording() {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  }

  function handleTypedSubmit(e) {
    e.preventDefault();
    if (!typedText.trim()) {
      setError('Please type what you need (bill items or order request).');
      return;
    }
    runExtract({ text: typedText });
  }

  async function handleConfirmRun(confirmedExtracted) {
    setStartingRun(true);
    setError('');
    try {
      const { data } = await api.post('/runs', {
        goal: goal.trim() || null,
        inputType: extraction.inputType,
        extracted: confirmedExtracted,
      });
      navigate(`/runs/${data.run.id}`);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to start run'));
      setStartingRun(false);
    }
  }

  if (extraction) {
    return (
      <div className="space-y-4">
        {error && (
          <div className="bg-white border-2 border-black text-black rounded-xl p-3 text-sm font-medium">
            {error}
          </div>
        )}
        <ConfirmExtracted
          initialData={extraction.extracted}
          goal={goal}
          inputType={extraction.inputType}
          retries={extraction.retries}
          onCancel={() => {
            setExtraction(null);
            setError('');
          }}
          onConfirm={handleConfirmRun}
          submitting={startingRun}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Three Large Sticker Action Buttons */}
      <div className="space-y-3">
        <button
          type="button"
          disabled={extracting || recording}
          onClick={() => fileInputRef.current?.click()}
          className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl bg-white hover:bg-neutral-50 border-2 border-black shadow-[0_3px_0_#111] disabled:opacity-60 text-left cursor-pointer transition active:translate-y-0.5"
        >
          <BillCameraSticker className="w-14 h-14 shrink-0" />
          <div>
            <span className="block text-lg font-extrabold text-black">Scan Bill</span>
            <span className="block text-sm text-neutral-500">Photo of your bill</span>
          </div>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          capture="environment"
          onChange={handleFileSelected}
          className="hidden"
        />

        {!recording ? (
          <button
            type="button"
            disabled={extracting}
            onClick={startRecording}
            className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl bg-white hover:bg-neutral-50 border-2 border-black shadow-[0_3px_0_#111] disabled:opacity-60 text-left cursor-pointer transition active:translate-y-0.5"
          >
            <MicSticker className="w-14 h-14 shrink-0" />
            <div>
              <span className="block text-lg font-extrabold text-black">Speak</span>
              <span className="block text-sm text-neutral-500">Just tell me</span>
            </div>
          </button>
        ) : (
          <button
            type="button"
            onClick={stopRecording}
            className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl bg-[#3730A3] text-white border-2 border-black shadow-[0_3px_0_#111] text-left cursor-pointer"
          >
            <div className="w-14 h-14 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Square className="w-7 h-7 fill-current" />
            </div>
            <div>
              <span className="block text-lg font-extrabold">Stop Recording</span>
              <span className="block text-sm text-neutral-200">Tap when finished speaking</span>
            </div>
          </button>
        )}

        <button
          type="button"
          disabled={extracting || recording}
          onClick={() => textInputRef.current?.focus()}
          className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl bg-white hover:bg-neutral-50 border-2 border-black shadow-[0_3px_0_#111] disabled:opacity-60 text-left cursor-pointer transition active:translate-y-0.5"
        >
          <KeyboardPencilSticker className="w-14 h-14 shrink-0" />
          <div>
            <span className="block text-lg font-extrabold text-black">Type</span>
            <span className="block text-sm text-neutral-500">Write it down</span>
          </div>
        </button>
      </div>

      {/* Low Stock Pill Card */}
      <Link
        to="/inventory"
        className="block bg-white hover:bg-neutral-50 rounded-2xl border border-neutral-200 px-4 py-3.5 text-sm font-bold text-black transition"
      >
        {lowStockCount === null
          ? 'Check shop stock'
          : lowStockCount > 0
            ? `${lowStockCount} item${lowStockCount === 1 ? ' is' : 's are'} low in stock`
            : 'All items are well stocked'}
      </Link>

      {extracting && (
        <div className="flex items-center justify-center gap-2.5 bg-white border-2 border-[#3730A3] rounded-2xl p-4 text-black font-bold text-sm">
          <Loader2 className="w-5 h-5 animate-spin text-[#3730A3]" />
          Reading with Gemini AI... Please wait.
        </div>
      )}

      {error && (
        <div className="bg-white border-2 border-black rounded-2xl p-3.5 text-sm text-black">
          <p className="font-bold">{error}</p>
          <p className="text-xs mt-1 text-neutral-600">
            Retake a clearer photo/voice or type your request below.
          </p>
        </div>
      )}

      {/* Always-visible Type instead & Optional Goal */}
      <form
        onSubmit={handleTypedSubmit}
        className="bg-white rounded-2xl border border-neutral-200 p-4 space-y-3"
      >
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-neutral-600 uppercase tracking-wide">
            Optional Goal
          </label>
          <input
            type="text"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="e.g. Add this supplier bill to my stock"
            className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#3730A3]"
          />
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {QUICK_GOALS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setGoal(q)}
                className="text-xs bg-neutral-100 hover:bg-neutral-200 text-neutral-800 border border-neutral-300 px-2.5 py-1 rounded-full cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2 pt-1 border-t border-neutral-100">
          <label className="block text-xs font-bold text-neutral-700">Type instead</label>
          <textarea
            ref={textInputRef}
            rows={2}
            value={typedText}
            onChange={(e) => setTypedText(e.target.value)}
            placeholder='e.g. "Sold 2 kg rice and 1 kg sugar" or "Order 10 kg rice from Balaji"'
            className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#3730A3]"
          />
          <button
            type="submit"
            disabled={extracting || !typedText.trim()}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#3730A3] hover:opacity-90 disabled:opacity-40 text-white font-bold text-sm cursor-pointer"
          >
            Review &amp; Confirm
          </button>
        </div>
      </form>
    </div>
  );
}
