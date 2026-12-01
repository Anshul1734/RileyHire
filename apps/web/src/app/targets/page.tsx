'use client';

import type { CreateSessionResponse, Document, InterviewType, PipelineKind, RoleTrack, Target } from '@vic/contracts';
import {
  Brain,
  Briefcase,
  Code2,
  FileText,
  FolderGit2,
  MessagesSquare,
  Mic,
  Plus,
  Target as TargetIcon,
  Trash2,
  UploadCloud,
  Workflow,
  Zap,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type DragEvent, type FormEvent } from 'react';
import { AppShell } from '@/components/app-shell';
import {
  Alert,
  Badge,
  Button,
  Card,
  ChoiceCards,
  cx,
  Empty,
  ErrorText,
  Field,
  IconButton,
  Input,
  PageHeader,
  Segmented,
  Skeleton,
  Textarea,
} from '@/components/ui';
import { api } from '@/lib/api';
import { TRACK_LABEL, TYPE_LABEL } from '@/lib/format';

const docTone = (s: Document['status']) => (s === 'READY' ? 'good' : s === 'FAILED' ? 'bad' : 'info');
const DOC_DOT = { good: 'var(--good)', bad: 'var(--critical)', info: 'var(--accent)' } as const;
const docLabel = (d: Document) =>
  d.status === 'READY' ? `Ready · ${d.chunkCount} sections` : d.status === 'FAILED' ? 'Failed' : d.status === 'PROCESSING' ? 'Indexing…' : 'Queued';

const TYPE_OPTIONS: { value: InterviewType; title: string; description: string; icon: typeof Brain }[] = [
  { value: 'BEHAVIORAL', title: 'Behavioral', description: 'STAR stories: ownership, conflict, impact and reflection.', icon: MessagesSquare },
  { value: 'DSA_DISCUSSION', title: 'DSA discussion', description: 'Talk through approach, trade-offs and complexity out loud.', icon: Code2 },
  { value: 'PROJECT_DEEP_DIVE', title: 'Project deep-dive', description: 'Architecture, design decisions and what you would change.', icon: FolderGit2 },
];

export default function PracticePage() {
  const router = useRouter();
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [t, d] = await Promise.all([api<Target[]>('/targets'), api<Document[]>('/documents')]);
    setTargets(t);
    setDocuments(d);
  }, []);

  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load]);

  // The interview room bundles the LiveKit client; load it now so "Start interview" opens instantly.
  useEffect(() => {
    router.prefetch('/interview/prefetch');
  }, [router]);

  // Poll while ingestion is running so statuses update without a reload.
  const ingesting = documents.some((d) => d.status === 'PENDING' || d.status === 'PROCESSING');
  useEffect(() => {
    if (!ingesting) return;
    const timer = setInterval(() => void api<Document[]>('/documents').then(setDocuments).catch(() => undefined), 1500);
    return () => clearInterval(timer);
  }, [ingesting]);

  const resumes = documents.filter((d) => d.kind === 'RESUME');
  const hasResume = resumes.some((r) => r.status === 'READY');

  return (
    <AppShell>
      <PageHeader
        title="Practice"
        description="Add your resume once, create a target for each role you are preparing for, then start a spoken interview with Riley."
      />
      <ErrorText>{error}</ErrorText>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,380px)_1fr]">
        <div className="space-y-4 lg:sticky lg:top-8">
          <ResumeCard resumes={resumes} onChange={load} />
          <NewTargetCard onCreated={load} />
        </div>

        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Your targets</h2>
            {targets && targets.length > 0 && <span className="text-xs text-ink-3">{targets.length} total</span>}
          </div>
          {!targets ? (
            <Skeleton className="h-72" />
          ) : targets.length === 0 ? (
            <Empty icon={TargetIcon} title="No interview targets yet">
              Create one on the left: choose the role, company and interview type, then start talking to Riley.
            </Empty>
          ) : (
            targets.map((t) => (
              <TargetCard
                key={t.id}
                target={t}
                documents={documents.filter((d) => d.targetId === t.id && d.kind === 'JOB_DESCRIPTION')}
                hasResume={hasResume}
                onChange={load}
                onStarted={(id) => router.push(`/interview/${id}`)}
              />
            ))
          )}
        </div>
      </div>
    </AppShell>
  );
}

function ResumeCard({ resumes, onChange }: { resumes: Document[]; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set('kind', 'RESUME');
    form.set('file', file);
    try {
      await api('/documents', { method: 'POST', body: form });
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void upload(f);
  }

  return (
    <Card title="Resume" description="Indexed so Riley can ask about your own projects.">
      {resumes.length > 0 && (
        <ul className="mb-3 space-y-2">
          {resumes.map((r) => (
            <DocumentRow key={r.id} doc={r} onChange={onChange} />
          ))}
        </ul>
      )}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cx(
          'flex cursor-pointer flex-col items-center rounded-lg border border-dashed px-4 py-6 text-center transition',
          dragging ? 'border-accent bg-accent-soft' : 'border-line-strong hover:border-accent/60 hover:bg-surface-2',
        )}
      >
        <UploadCloud className={cx('h-6 w-6', dragging ? 'text-accent' : 'text-ink-3')} aria-hidden />
        <span className="mt-2 text-sm font-medium text-ink">{busy ? 'Uploading…' : resumes.length ? 'Replace or add a resume' : 'Upload your resume'}</span>
        <span className="mt-0.5 text-xs text-ink-3">Drag and drop, or click · PDF, DOCX, TXT, MD up to 5 MB</span>
        <input
          type="file"
          className="sr-only"
          accept=".pdf,.docx,.txt,.md"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = '';
          }}
        />
      </label>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

function DocumentRow({ doc, onChange }: { doc: Document; onChange: () => Promise<void> }) {
  return (
    <li className="flex items-center gap-3 rounded-lg border border-line bg-page px-3 py-2">
      <FileText className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink" title={doc.filename}>
          {doc.filename}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: DOC_DOT[docTone(doc.status)] }} />
          {docLabel(doc)}
        </p>
        {doc.error && <p className="truncate text-xs text-critical-text">{doc.error}</p>}
      </div>
      <IconButton
        icon={Trash2}
        label={`Remove ${doc.filename}`}
        className="hover:text-critical-text"
        onClick={() => void api(`/documents/${doc.id}`, { method: 'DELETE' }).then(onChange)}
      />
    </li>
  );
}

function NewTargetCard({ onCreated }: { onCreated: () => Promise<void> }) {
  const [role, setRole] = useState('');
  const [company, setCompany] = useState('');
  const [track, setTrack] = useState<RoleTrack>('SOFTWARE');
  const [interviewType, setType] = useState<InterviewType>('BEHAVIORAL');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api('/targets', { method: 'POST', json: { role, company: company || undefined, track, interviewType } });
      setRole('');
      setCompany('');
      await onCreated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="New interview target" description="What are you preparing for?">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Role">
          <Input required minLength={2} placeholder="Backend Software Engineer" value={role} onChange={(e) => setRole(e.target.value)} />
        </Field>
        <Field label="Company" hint="Optional. Riley uses it to frame the interview.">
          <Input placeholder="Acme Cloud" value={company} onChange={(e) => setCompany(e.target.value)} />
        </Field>
        <div>
          <span className="mb-1.5 block text-[13px] font-medium text-ink">Track</span>
          <Segmented<RoleTrack>
            label="Track"
            value={track}
            onChange={setTrack}
            className="flex w-full"
            options={[
              { value: 'SOFTWARE', label: 'Software' },
              { value: 'AI_ML', label: 'AI / ML' },
              { value: 'DATA', label: 'Data' },
            ]}
          />
        </div>
        <div>
          <span className="mb-1.5 block text-[13px] font-medium text-ink">Interview type</span>
          <ChoiceCards<InterviewType> label="Interview type" value={interviewType} onChange={setType} options={TYPE_OPTIONS} />
        </div>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" icon={Plus} loading={busy} className="w-full">
          Create target
        </Button>
      </form>
    </Card>
  );
}

function TargetCard({
  target,
  documents,
  hasResume,
  onChange,
  onStarted,
}: {
  target: Target;
  documents: Document[];
  hasResume: boolean;
  onChange: () => Promise<void>;
  onStarted: (sessionId: string) => void;
}) {
  const [jd, setJd] = useState('');
  const [showJd, setShowJd] = useState(false);
  const [pipeline, setPipeline] = useState<PipelineKind>('CASCADE');
  const [minutes, setMinutes] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const TypeIcon = TYPE_OPTIONS.find((o) => o.value === target.interviewType)?.icon ?? Briefcase;

  async function saveJd() {
    const form = new FormData();
    form.set('kind', 'JOB_DESCRIPTION');
    form.set('targetId', target.id);
    form.set('text', jd);
    form.set('title', `${target.role} job description`);
    try {
      await api('/documents', { method: 'POST', body: form });
      setJd('');
      setShowJd(false);
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const res = await api<CreateSessionResponse>('/sessions', {
        method: 'POST',
        json: { targetId: target.id, pipeline, timeLimitMin: minutes },
      });
      // The join token is kept for this tab only.
      sessionStorage.setItem(`vic:lk:${res.session.id}`, JSON.stringify(res.livekit));
      onStarted(res.session.id);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
      <header className="flex items-start gap-3 border-b border-line px-5 py-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
          <TypeIcon className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold text-ink">
            {target.role}
            {target.company && <span className="font-normal text-ink-3"> at {target.company}</span>}
          </h3>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Badge tone="info">{TYPE_LABEL[target.interviewType]}</Badge>
            <Badge>{TRACK_LABEL[target.track]}</Badge>
          </div>
        </div>
        <IconButton
          icon={Trash2}
          label={`Delete target ${target.role}`}
          className="hover:text-critical-text"
          onClick={() => {
            if (confirm(`Delete the target "${target.role}"? Past sessions are kept.`)) {
              void api(`/targets/${target.id}`, { method: 'DELETE' }).then(onChange);
            }
          }}
        />
      </header>

      <div className="grid gap-6 p-5 md:grid-cols-2">
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-[13px] font-medium text-ink">Job description</h4>
            {!showJd && (
              <button className="text-xs font-medium text-accent hover:underline" onClick={() => setShowJd(true)}>
                {documents.length ? 'Replace' : 'Add'}
              </button>
            )}
          </div>
          {documents.length > 0 ? (
            <ul className="space-y-2">
              {documents.map((d) => (
                <DocumentRow key={d.id} doc={d} onChange={onChange} />
              ))}
            </ul>
          ) : (
            !showJd && <p className="text-sm text-ink-3">Optional. Paste the posting so Riley asks about the skills it lists.</p>
          )}
          {showJd && (
            <div className="mt-2">
              <Textarea autoFocus placeholder="Paste the job description…" value={jd} onChange={(e) => setJd(e.target.value)} />
              <div className="mt-2 flex gap-2">
                <Button size="sm" disabled={jd.trim().length < 20} onClick={() => void saveJd()}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setShowJd(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div>
            <span className="mb-1.5 block text-[13px] font-medium text-ink">Pipeline</span>
            <ChoiceCards<PipelineKind>
              label="Pipeline"
              value={pipeline}
              onChange={setPipeline}
              options={[
                {
                  value: 'CASCADE',
                  title: 'Cascade',
                  description: 'Speech-to-text → LLM → voice. Works on free tiers.',
                  icon: Workflow,
                  badge: <Badge tone="good">Recommended</Badge>,
                },
                {
                  value: 'SPEECH_TO_SPEECH',
                  title: 'Speech-to-speech',
                  description: 'One realtime model. Needs an OpenAI key.',
                  icon: Zap,
                  badge: <Badge>Experimental</Badge>,
                },
              ]}
            />
          </div>
          <div>
            <span className="mb-1.5 block text-[13px] font-medium text-ink">Length (minutes)</span>
            <Segmented<number>
              label="Interview length in minutes"
              value={minutes}
              onChange={setMinutes}
              className="flex w-full"
              options={[5, 10, 15, 20, 30].map((m) => ({ value: m, label: String(m), title: `${m} minutes` }))}
            />
          </div>
        </div>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-page/60 px-5 py-3.5">
        <p className="text-xs text-ink-3">
          {hasResume ? 'Use headphones so Riley does not hear itself.' : 'Tip: upload a resume first so questions are about your own experience.'}
        </p>
        <Button icon={Mic} loading={busy} onClick={() => void start()}>
          Start interview
        </Button>
      </footer>
      {error && (
        <div className="px-5 pb-4">
          <Alert tone="bad">{error}</Alert>
        </div>
      )}
    </section>
  );
}
