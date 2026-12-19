import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { requireData, type ConsoleClient, type Schema, type WriteKeys, type WriteOperation } from './api';
import { Dialog } from './incidents';
import { Empty, Failure } from './ui';

export interface ActivityScope {
  client: ConsoleClient;
  keys: WriteKeys;
  user: Schema['SessionUser'];
  item: Schema['ActivityWithPlan'];
}

export function useResource<T>(read: (signal: AbortSignal) => Promise<T>, enabled = true) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(enabled);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => {
    setLoading(true);
    setRevision((value) => value + 1);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    read(controller.signal)
      .then((value) => { if (!controller.signal.aborted) setData(value); })
      .catch((problem: unknown) => { if (!controller.signal.aborted) setError(problem); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [read, revision, enabled]);
  return { data, error, loading, refresh };
}

export function useHistory(client: ConsoleClient, activityId: string, enabled: boolean) {
  const read = useCallback(async (signal: AbortSignal) => requireData(await client.GET(
    '/activities/{activityId}/history', { params: { path: { activityId } }, signal },
  )), [activityId, client]);
  return useResource(read, enabled);
}

export async function writeActivity<T>(
  { keys, user, item }: ActivityScope, operation: WriteOperation, body: object,
  post: (header: { 'Idempotency-Key': string }) => Promise<T>,
) {
  const write = keys.headers(user.role, operation, item.activity.activityId, body);
  const data = await post(write.headers);
  write.complete();
  return data;
}

export function FormDialog({ title, close, save, children, submitLabel, afterError }: {
  title: string;
  close: () => void;
  save: (data: FormData) => Promise<void>;
  children: ReactNode;
  submitLabel: string;
  afterError?: (error: unknown) => void;
}) {
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const data = new FormData(event.currentTarget);
    busy.current = true;
    setSaving(true);
    setError(undefined);
    try {
      await save(data);
      close();
    } catch (problem) {
      setError(problem);
      afterError?.(problem);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return <Dialog title={title} close={() => { if (!busy.current) close(); }}>
    <form className="form" onSubmit={(event) => void submit(event)}>
      <fieldset className="operation-fields" disabled={saving}>{children}</fieldset>
      {error != null && <Failure error={error} />}
      <div className="actions modal-actions">
        <button type="button" onClick={close} disabled={saving}>返回</button>
        <button type="submit" className="primary" disabled={saving}>{saving ? '提交中…' : submitLabel}</button>
      </div>
    </form>
  </Dialog>;
}

export function Panel({ title, intro, action, children }: {
  title: string; intro?: string; action?: ReactNode; children: ReactNode;
}) {
  return <section className="panel" aria-label={title}>
    <div className="panel-heading"><div><div><h2>{title}</h2>{intro && <p>{intro}</p>}</div></div>{action}</div>
    <div className="panel-body stack">{children}</div>
  </section>;
}

export function Reload({ busy, refresh, label }: { busy: boolean; refresh: () => void; label: string }) {
  return <button type="button" onClick={refresh} disabled={busy} aria-label={label}>
    <RefreshCw size={16} /> 刷新
  </button>;
}

export function LoadState({ loading, error, empty }: { loading: boolean; error: unknown; empty: string }) {
  return error != null ? <Failure error={error} /> : <Empty>{loading ? '正在读取…' : empty}</Empty>;
}

export function formText(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

// OpenAPI leaves nested history and entry details open. Read only fields with a checked shape.
export function record(value: unknown): Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function records(value: unknown) {
  return Array.isArray(value) ? value.map(record) : [];
}

export function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
