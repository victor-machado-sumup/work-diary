import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  MonacoEditor,
  type MonacoEditorHandle,
} from '@/components/monaco-editor';
import { MarkdownPreview } from '@/components/markdown-preview';
import {
  SettingsDialog,
  hasMissingRequiredSecrets,
} from '@/components/settings-dialog';
import {
  ActivitySidebar,
  buildActivityContext,
  useActivitySources,
} from '@/components/activity-sidebar';
import { WeekView } from '@/components/week-view';

function App() {
  // Current editor text (the selected item's content, or the full log read-only).
  const [content, setContent] = useState('');
  // User edits to activity content, by activity id.
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const programmatic = useRef(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [topLine, setTopLine] = useState(1);
  const editorHandle = useRef<MonacoEditorHandle>(null);
  const sources = useActivitySources();
  const items = sources.items.filter((i) => !removed.has(i.id));
  const [view, setView] = useState<'today' | 'week'>('today');
  const [settingsOpen, setSettingsOpen] = useState(false);

  // First run: ask for missing credentials right away.
  useEffect(() => {
    void hasMissingRequiredSecrets().then((missing) => {
      if (missing) setSettingsOpen(true);
    });
  }, []);

  /** Replaces the editor text without treating it as a user edit. */
  const showInEditor = useCallback((text: string) => {
    programmatic.current = true;
    try {
      editorHandle.current?.setValue(text);
    } finally {
      programmatic.current = false;
    }
    setContent(text);
  }, []);

  const showLog = useCallback(() => {
    selectedRef.current = null;
    setSelectedId(null);
  }, []);

  const handleChange = (value: string) => {
    setContent(value);
    if (programmatic.current) return;
    if (selectedRef.current) {
      const id = selectedRef.current;
      setEdits((prev) => ({ ...prev, [id]: value }));
    }
  };

  const removeActivity = (id: string) => {
    setRemoved((prev) => new Set(prev).add(id));
    if (selectedRef.current === id) showLog();
  };

  const selectActivity = (id: string) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    selectedRef.current = id;
    setSelectedId(id);
    showInEditor(edits[id] ?? item.content ?? '');
  };

  // The daily log is every activity item (title + content) concatenated.
  const activityContext = buildActivityContext(
    items.map((i) => (i.id in edits ? { ...i, content: edits[i.id] } : i)),
  );

  // With no item selected, the editor shows the full log (read-only).
  useEffect(() => {
    if (selectedId === null) showInEditor(activityContext);
  }, [selectedId, activityContext, showInEditor]);

  const togglePreview = () => {
    // Read the viewport while the editor is still visible.
    if (!preview) setTopLine(editorHandle.current?.getTopLine() ?? 1);
    setPreview(!preview);
  };

  const save = async () => {
    setSaveError(null);
    try {
      setSavedPath(await window.notes.save(activityContext));
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <div className="flex gap-2">
        <Button
          size="sm"
          variant={view === 'today' ? 'default' : 'outline'}
          onClick={() => setView('today')}
        >
          Today
        </Button>
        <Button
          size="sm"
          variant={view === 'week' ? 'default' : 'outline'}
          onClick={() => setView('week')}
        >
          Week
        </Button>
      </div>
      <WeekView
        className={view === 'week' ? 'flex min-h-0 flex-1 gap-2' : 'hidden'}
      />
      <div
        className={view === 'today' ? 'flex min-h-0 flex-1 gap-2' : 'hidden'}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex min-h-0 flex-1 gap-2">
            <MonacoEditor
              disabled={selectedId === null}
              className="min-h-0 flex-1 overflow-hidden rounded-md border"
              onChange={handleChange}
              hidden={preview}
              handleRef={editorHandle}
            />
            {preview && (
              <MarkdownPreview
                className="min-h-0 flex-1 overflow-y-auto rounded-md border"
                content={content}
                topLine={topLine}
              />
            )}
          </div>
        </div>
        <div className="flex w-fit min-w-[300px] shrink-0 flex-col gap-2">
          <ActivitySidebar
            className="min-h-0 w-0 min-w-full flex-1 overflow-y-auto"
            sources={sources}
            items={items}
            onRemove={removeActivity}
            selectedId={selectedId}
            onSelect={selectActivity}
            onShowLog={showLog}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => setSettingsOpen(true)}>
              Settings
            </Button>
            <Button variant="outline" onClick={togglePreview}>
              {preview ? 'Edit' : 'Preview'}
            </Button>
            <Button onClick={() => void save()}>Save</Button>
          </div>
        </div>
      </div>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onSaved={(secrets, settings) => {
          const changed = new Set<string>([...secrets, ...settings]);
          const touched = (...keys: string[]) =>
            keys.some((k) => changed.has(k));
          // Refetch only the sources whose credentials or options changed.
          if (
            touched(
              'WORK_DIARY_GOOGLE_CLIENT_ID',
              'WORK_DIARY_GOOGLE_CLIENT_SECRET',
            )
          ) {
            void sources.calendar.load();
          }
          if (touched('WORK_DIARY_GITHUB_TOKEN')) void sources.github.load();
          if (touched('WORK_DIARY_SLACK_LOOKBACK_DAYS')) {
            void sources.slack.load();
          }
          if (
            touched(
              'WORK_DIARY_JIRA_TOKEN',
              'WORK_DIARY_JIRA_URL',
              'WORK_DIARY_JIRA_EMAIL',
              'WORK_DIARY_JIRA_PROJECT',
            )
          ) {
            void sources.jira.load();
          }
        }}
      />
      <Dialog
        open={savedPath !== null}
        onOpenChange={(o) => !o && setSavedPath(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Notes saved</DialogTitle>
            <DialogDescription className="break-all">
              {savedPath}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSavedPath(null)}>
              Keep editing
            </Button>
            <Button onClick={() => void window.notes.quit()}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={saveError !== null}
        onOpenChange={(o) => !o && setSaveError(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Could not save</DialogTitle>
            <DialogDescription className="break-all">
              {saveError}
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const root = createRoot(document.getElementById('root')!);
root.render(<App />);
