'use client';

import type { User } from '@vic/contracts';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Button, Card, ErrorText, Field, Input } from '@/components/ui';
import { api, setAuth } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function SettingsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [me, setMe] = useState<User | null>(null);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    api<User>('/users/me').then(setMe).catch((e: Error) => setError(e.message));
  }, []);

  async function toggleAudio(retainAudio: boolean) {
    setMe(await api<User>('/users/me', { method: 'PATCH', json: { retainAudio } }));
  }

  async function deleteEverything() {
    setDeleting(true);
    try {
      await api('/users/me', { method: 'DELETE' });
      setAuth(null);
      router.replace('/register');
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
    }
  }

  return (
    <AppShell>
      <h1 className="mb-6 text-xl font-semibold">Settings</h1>
      <ErrorText>{error}</ErrorText>
      <div className="grid max-w-3xl gap-4">
        <Card title="Privacy">
          <p className="text-sm text-ink-2">
            Transcripts and scores are stored so you can review them and track progress. Audio is not recorded unless
            you opt in here, and raw documents are never written to logs.
          </p>
          <label className="mt-4 flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={me?.retainAudio ?? false}
              disabled={!me}
              onChange={(e) => void toggleAudio(e.target.checked)}
            />
            Allow audio recordings of my sessions to be kept
          </label>
        </Card>

        <Card title="Delete my data">
          <p className="text-sm text-ink-2">
            Permanently deletes your account, uploaded documents, their search index entries, every session transcript,
            timing and scorecard. This cannot be undone.
          </p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="w-72">
              <Field label={`Type ${user?.email ?? 'your email'} to confirm`}>
                <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </Field>
            </div>
            <Button variant="danger" disabled={confirm !== user?.email || deleting} onClick={() => void deleteEverything()}>
              {deleting ? 'Deleting…' : 'Delete everything'}
            </Button>
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
