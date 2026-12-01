'use client';

import type { CreateSessionResponse, Document, InterviewType, PipelineKind, RoleTrack, Target } from '@vic/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AppShell } from '@/components/app-shell';
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { PIPELINE_LABEL, TRACK_LABEL, TYPE_LABEL } from '@/lib/format';

const docTone = (s: Document['status']) => (s === 'READY' ? 'good' : s === 'FAILED' ? 'bad' : 'info');

export default function TargetsPage() {
  const router = useRouter();
  const [targets, setTargets] = useState<Target[]>([]);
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

  // Poll while ingestion is running so statuses update without a reload.
  const ingesting = documents.some((d) => d.status === 'PENDING' || d.status === 'PROCESSING');
  useEffect(() => {
    if (!ingesting) return;
    const timer = setInterval(() => void api<Document[]>('/documents').then(setDocuments).catch(() => undefined), 1500);
    return () => clearInterval(timer);
  }, [ingesting]);

  const resumes = documents.filter((d) => d.kind === 'RESUME');

  return (
    <AppShell>
      <h1 className="text-xl font-semibold">Practice</h1>
      <p className="mb-6 text-sm text-ink-2">
        Add your resume once, create a target for each role you are preparing for, then start a spoken interview.
      </p>
      <ErrorText>{error}</ErrorText>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4">
          <ResumeCard resumes={resumes} onChange={load} />
          <NewTargetCard onCreated={load} />
        </div>
        <div className="space-y-4 lg:col-span-2">
          {targets.length === 0 ? (
            <Empty title="No interview targets yet">Create one to choose the role, company and interview type.</Empty>
          ) : (
            targets.map((t) => (
              <TargetCard
                key={t.id}
                target={t}
                documents={documents.filter((d) => d.targetId === t.id && d.kind === 'JOB_DESCRIPTION')}
                hasResume={resumes.some((r) => r.status === 'READY')}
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

  return (
    <Card title="Resume">
      {resumes.length > 0 && (
        <ul className="mb-3 space-y-2">
          {resumes.map((r) => (
            <DocumentRow key={r.id} doc={r} onChange={onChange} />
          ))}
        </ul>
      )}
      <label className="block cursor-pointer rounded-lg border border-dashed border-line p-4 text-center text-sm text-ink-2 hover:bg-surface-2">
        {busy ? 'Uploading…' : 'Upload PDF, DOCX, TXT or MD (max 5 MB)'}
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
      <p className="mt-2 text-xs text-ink-2">The resume is split into sections and indexed so the interviewer can ask about your own projects.</p>
    </Card>
  );
}

function DocumentRow({ doc, onChange }: { doc: Document; onChange: () => Promise<void> }) {
  return (
    <li className="flex items-center justify-between gap-2 text-sm">
      <span className="truncate" title={doc.filename}>
        {doc.filename}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <Badge tone={docTone(doc.status)}>
          {doc.status === 'READY' ? `${doc.chunkCount} chunks` : doc.status.toLowerCase()}
        </Badge>
        <button
          className="text-xs text-ink-2 hover:text-critical"
          onClick={() => void api(`/documents/${doc.id}`, { method: 'DELETE' }).then(onChange)}
          aria-label={`Delete ${doc.filename}`}
        >
          Remove
        </button>
      </span>
      {doc.error && <span className="sr-only">{doc.error}</span>}
    </li>
  );
}

function NewTargetCard({ onCreated }: { onCreated: () => Promise<void> }) {
  const [role, setRole] = useState('');
  const [company, setCompany] = useState('');
  const [track, setTrack] = useState<RoleTrack>('SOFTWARE');
  const [interviewType, setType] = useState<InterviewType>('BEHAVIORAL');
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api('/targets', { method: 'POST', json: { role, company: company || undefined, track, interviewType } });
      setRole('');
      setCompany('');
      await onCreated();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <Card title="New interview target">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Role">
          <Input required minLength={2} placeholder="Backend Software Engineer" value={role} onChange={(e) => setRole(e.target.value)} />
        </Field>
        <Field label="Company (optional)">
          <Input placeholder="Acme Cloud" value={company} onChange={(e) => setCompany(e.target.value)} />
        </Field>
        <Field label="Track">
          <Select value={track} onChange={(e) => setTrack(e.target.value as RoleTrack)}>
            {Object.entries(TRACK_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Interview type">
          <Select value={interviewType} onChange={(e) => setType(e.target.value as InterviewType)}>
            {Object.entries(TYPE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" className="w-full">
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
  const [pipeline, setPipeline] = useState<PipelineKind>('CASCADE');
  const [minutes, setMinutes] = useState(15);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function saveJd() {
    const form = new FormData();
    form.set('kind', 'JOB_DESCRIPTION');
    form.set('targetId', target.id);
    form.set('text', jd);
    form.set('title', `${target.role} job description`);
    try {
      await api('/documents', { method: 'POST', body: form });
      setJd('');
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
    <Card
      title={
        <span>
          {target.role}
          {target.company && <span className="font-normal text-ink-2"> · {target.company}</span>}
        </span>
      }
      action={
        <button className="text-xs text-ink-2 hover:text-critical" onClick={() => void api(`/targets/${target.id}`, { method: 'DELETE' }).then(onChange)}>
          Delete
        </button>
      }
    >
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone="info">{TYPE_LABEL[target.interviewType]}</Badge>
        <Badge>{TRACK_LABEL[target.track]}</Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="mb-2 text-xs font-medium text-ink-2">Job description</h3>
          {documents.length > 0 && (
            <ul className="mb-2 space-y-2">
              {documents.map((d) => (
                <DocumentRow key={d.id} doc={d} onChange={onChange} />
              ))}
            </ul>
          )}
          <Textarea placeholder="Paste the job description…" value={jd} onChange={(e) => setJd(e.target.value)} />
          <Button variant="secondary" className="mt-2" disabled={jd.trim().length < 20} onClick={() => void saveJd()}>
            Save job description
          </Button>
        </div>

        <div className="space-y-3">
          <Field label="Pipeline">
            <Select value={pipeline} onChange={(e) => setPipeline(e.target.value as PipelineKind)}>
              {Object.entries(PIPELINE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Length">
            <Select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {[5, 10, 15, 20, 30].map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </Select>
          </Field>
          {!hasResume && <p className="text-xs text-ink-2">Tip: upload a resume first so questions are about your own experience.</p>}
          <ErrorText>{error}</ErrorText>
          <Button className="w-full" disabled={busy} onClick={() => void start()}>
            {busy ? 'Starting…' : 'Start interview'}
          </Button>
        </div>
      </div>
    </Card>
  );
}
