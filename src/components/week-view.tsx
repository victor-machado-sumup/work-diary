import { useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  MonacoEditor,
  type MonacoEditorHandle,
} from '@/components/monaco-editor';
import { ModelPicker } from '@/components/model-picker';
import { MarkdownPreview } from '@/components/markdown-preview';
import type { CompanyValue, WeekInfo } from '@/shared/types';

const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const shiftWeek = (start: string, weeks: number) => {
  const [y, m, d] = start.split('-').map(Number);
  return toIso(new Date(y, m - 1, d + weeks * 7, 12));
};

const dayName = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString(undefined, {
    weekday: 'short',
  });
};

type AiState = 'idle' | 'generating' | 'error';

export function WeekView({ className }: { className?: string }) {
  const [anchor, setAnchor] = useState(() => toIso(new Date()));
  const [week, setWeek] = useState<WeekInfo | null>(null);
  const [skipDays, setSkipDays] = useState<Set<string>>(new Set());
  const [values, setValues] = useState<CompanyValue[]>([]);
  const [skipValues, setSkipValues] = useState<Set<string>>(new Set());
  const [digest, setDigest] = useState('');
  const [dayText, setDayText] = useState<{ date: string; text: string } | null>(
    null,
  );
  const [request, setRequest] = useState('');
  const [preview, setPreview] = useState(false);
  const [topLine, setTopLine] = useState(1);
  const [ai, setAi] = useState<AiState>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [deviceCode, setDeviceCode] = useState<{
    userCode: string;
    verificationUri: string;
  } | null>(null);
  const [model, setModel] = useState<{ value: string; fromEnv: boolean }>({
    value: '',
    fromEnv: false,
  });
  const editor = useRef<MonacoEditorHandle>(null);
  const programmatic = useRef(false);

  const showDigest = useCallback((text: string) => {
    programmatic.current = true;
    try {
      editor.current?.setValue(text);
    } finally {
      programmatic.current = false;
    }
    setDigest(text);
  }, []);

  useEffect(() => {
    void window.settings.get().then((st) =>
      setModel({
        value: st.WORK_DIARY_COPILOT_MODEL.value,
        fromEnv: st.WORK_DIARY_COPILOT_MODEL.source === 'env',
      }),
    );
  }, []);

  useEffect(() => {
    void window.copilot
      .getValues()
      .then(setValues)
      .catch((e) => setMessage(String(e)));
  }, []);

  // Load the week and any digest already saved for it.
  useEffect(() => {
    let cancelled = false;
    setDayText(null);
    setSkipDays(new Set());
    setMessage(null);
    void (async () => {
      const [info, saved] = await Promise.all([
        window.notes.getWeek(anchor),
        window.notes.readWeekly(anchor),
      ]);
      if (cancelled) return;
      setWeek(info);
      showDigest(saved ?? '');
    })();
    return () => {
      cancelled = true;
    };
  }, [anchor, showDigest]);

  const selectedDays =
    week?.days.filter((d) => d.exists && !skipDays.has(d.date)) ?? [];
  const selectedValues = values
    .filter((v) => !skipValues.has(v.name))
    .map((v) => v.name);
  const busy = ai === 'generating';

  const toggle = <T,>(set: Set<T>, item: T) => {
    const next = new Set(set);
    if (!next.delete(item)) next.add(item);
    return next;
  };

  const viewDay = async (date: string) => {
    if (dayText?.date === date) return setDayText(null);
    setDayText({ date, text: await window.notes.readDay(date) });
  };

  const run = async (task: () => Promise<string>) => {
    setAi('generating');
    setMessage(null);
    try {
      if (!(await window.copilot.isConnected())) {
        const off = window.copilot.onDeviceCode(setDeviceCode);
        try {
          await window.copilot.connect();
        } finally {
          off();
          setDeviceCode(null);
        }
      }
      showDigest(await task());
      setAi('idle');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
      setAi('error');
    }
  };

  const generate = () => {
    if (
      digest.trim() &&
      !window.confirm('Replace the current digest with a new one?')
    ) {
      return;
    }
    void run(async () =>
      window.copilot.generateWeekly(
        await Promise.all(
          selectedDays.map(async (d) => ({
            date: d.date,
            content: await window.notes.readDay(d.date),
          })),
        ),
        selectedValues,
      ),
    );
  };

  const revise = () => {
    const text = request.trim();
    if (!text || !digest.trim() || busy) return;
    void run(async () => {
      const revised = await window.copilot.reviseWeekly(
        digest,
        text,
        selectedValues,
      );
      setRequest('');
      return revised;
    });
  };

  const save = async () => {
    if (!week) return;
    try {
      const file = await window.notes.saveWeekly(anchor, digest);
      setMessage(`Saved to ${file}`);
      setWeek({ ...week, hasDigest: true });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  const togglePreview = () => {
    if (!preview) setTopLine(editor.current?.getTopLine() ?? 1);
    setPreview(!preview);
  };

  const canGenerate =
    !busy && selectedDays.length > 0 && selectedValues.length > 0;

  return (
    <div className={className}>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {(busy || message) && (
          <div className="rounded-md border px-3 py-2 text-sm break-words">
            {busy
              ? deviceCode
                ? `Authorize Copilot at ${deviceCode.verificationUri} with code ${deviceCode.userCode}`
                : 'Generating digest with Copilot...'
              : message}
          </div>
        )}
        <div className="flex min-h-0 flex-1 gap-2">
          <MonacoEditor
            disabled={busy}
            className="min-h-0 flex-1 overflow-hidden rounded-md border"
            onChange={(v) => {
              setDigest(v);
            }}
            hidden={preview}
            handleRef={editor}
          />
          {preview && (
            <MarkdownPreview
              className="min-h-0 flex-1 overflow-y-auto rounded-md border"
              content={digest}
              topLine={topLine}
            />
          )}
          {dayText && (
            <div className="min-h-0 flex-1 overflow-y-auto rounded-md border">
              <div className="px-4 pt-3 text-xs opacity-60">
                Daily log {dayText.date} (read-only)
              </div>
              <MarkdownPreview content={dayText.text} />
            </div>
          )}
        </div>
        <Textarea
          rows={3}
          className="resize-none"
          placeholder="Ask the model for changes to the digest... (Cmd+Enter to send)"
          value={request}
          disabled={busy || !digest.trim()}
          onChange={(e) => setRequest(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.metaKey) {
              e.preventDefault();
              revise();
            }
          }}
        />
      </div>
      <div className="flex w-72 shrink-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAnchor(shiftWeek(week?.start ?? anchor, -1))}
          >
            Prev
          </Button>
          <span className="text-sm">
            {week ? `${week.label}${week.hasDigest ? ' (saved)' : ''}` : '...'}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAnchor(shiftWeek(week?.start ?? anchor, 1))}
          >
            Next
          </Button>
        </div>
        <ModelPicker
          value={model.value}
          fromEnv={model.fromEnv}
          onChange={(value) => {
            setModel({ ...model, value });
            void window.settings.set({ WORK_DIARY_COPILOT_MODEL: value });
          }}
        />
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto rounded-md border p-3">
          <section>
            <h3 className="mb-1 text-xs font-semibold uppercase opacity-60">
              Daily logs
            </h3>
            {week?.days.map((d) => (
              <div key={d.date} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!d.exists}
                  checked={d.exists && !skipDays.has(d.date)}
                  onChange={() => setSkipDays(toggle(skipDays, d.date))}
                />
                <span className={d.exists ? '' : 'opacity-40'}>
                  {dayName(d.date)} {d.date.slice(5)}
                </span>
                {d.exists ? (
                  <button
                    className="ml-auto text-xs underline opacity-70"
                    onClick={() => void viewDay(d.date)}
                  >
                    {dayText?.date === d.date ? 'hide' : 'view'}
                  </button>
                ) : (
                  <span className="ml-auto text-xs opacity-40">no file</span>
                )}
              </div>
            ))}
          </section>
          <section>
            <h3 className="mb-1 text-xs font-semibold uppercase opacity-60">
              Values
            </h3>
            {values.map((v) => (
              <label
                key={v.name}
                className="flex items-center gap-2 text-sm"
                title={v.description}
              >
                <input
                  type="checkbox"
                  checked={!skipValues.has(v.name)}
                  onChange={() => setSkipValues(toggle(skipValues, v.name))}
                />
                {v.name}
              </label>
            ))}
          </section>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={togglePreview}>
            {preview ? 'Edit' : 'Preview'}
          </Button>
          <Button variant="outline" disabled={!canGenerate} onClick={generate}>
            Generate
          </Button>
          <Button disabled={!digest.trim() || busy} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}
