import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import type { CopilotDeviceCode, CopilotModel } from '@/shared/types';

/** Dropdown of the Copilot models available to the user, with a connect/refresh button. */
export function ModelPicker({
  value,
  onChange,
  fromEnv = false,
  label = 'Copilot model',
}: {
  value: string;
  onChange: (model: string) => void;
  /** The model is forced by an environment variable. */
  fromEnv?: boolean;
  label?: string;
}) {
  const [models, setModels] = useState<CopilotModel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [deviceCode, setDeviceCode] = useState<CopilotDeviceCode | null>(null);

  const load = async () => {
    setError(null);
    setLoading(true);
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
      setModels(await window.copilot.listModels());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  // Populate the list right away when Copilot is already connected.
  useEffect(() => {
    void window.copilot.isConnected().then((connected) => {
      if (!connected) return;
      void window.copilot
        .listModels()
        .then(setModels)
        .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    });
  }, []);

  const list = models ?? [];
  // Keep the current model selectable even if it is not in the list.
  const known = list.some((m) => m.id === value);

  return (
    <div className="flex flex-col gap-1 text-sm">
      <span>
        {label}
        {fromEnv && (
          <span className="text-muted-foreground">
            {' '}
            (set via environment variable)
          </span>
        )}
      </span>
      <div className="flex gap-2">
        <select
          className="h-8 min-w-0 flex-1 rounded-lg border bg-transparent px-2 text-sm"
          disabled={fromEnv}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {!known && value && <option value={value}>{value}</option>}
          {list.map((m) => (
            <option key={m.id} value={m.id} className="bg-background">
              {m.name}
              {m.vendor ? ` (${m.vendor})` : ''} - {m.id}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={() => void load()}
        >
          {models ? 'Refresh' : 'Load models'}
        </Button>
      </div>
      {deviceCode && (
        <span className="text-xs">
          Authorize Copilot at {deviceCode.verificationUri} with code{' '}
          {deviceCode.userCode}
        </span>
      )}
      {error && <span className="text-xs text-red-400">{error}</span>}
    </div>
  );
}
