'use client';

import {
  ArrowRight,
  BarChart3,
  ClipboardCheck,
  FileText,
  Layers,
  LineChart,
  Mic,
  ShieldCheck,
  Sparkles,
  Upload,
  Waves,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { Badge, LinkButton, Logo, LogoMark } from '@/components/ui';
import { useAuth } from '@/lib/auth';

const STEPS: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Upload,
    title: 'Add your resume and the role',
    body: 'Upload a resume and paste the job description. RileyHire indexes them so Riley can ask about your own projects.',
  },
  {
    icon: Mic,
    title: 'Talk to Riley, out loud',
    body: 'A real-time voice interview: Riley asks, listens, follows up on what you actually said and lets you interrupt.',
  },
  {
    icon: ClipboardCheck,
    title: 'Get a scored report',
    body: 'A rubric scorecard with evidence quoted from your answers, concrete suggestions and topics to practise next.',
  },
];

const FEATURES: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: FileText,
    title: 'Grounded in your background',
    body: 'Hybrid retrieval over your resume, the job description and 84 curated questions keeps every question relevant.',
  },
  {
    icon: Waves,
    title: 'Natural conversation',
    body: 'Streaming speech recognition, end-of-turn detection and interruption handling, so pauses and barge-ins feel human.',
  },
  {
    icon: ClipboardCheck,
    title: 'Rubric-based scoring',
    body: 'Six dimensions per interview type, each scored 1 to 5 with evidence. The overall score is computed, never guessed.',
  },
  {
    icon: Layers,
    title: 'Three interview types',
    body: 'Behavioral, DSA discussion and project deep-dive, for software, AI/ML and data roles.',
  },
  {
    icon: LineChart,
    title: 'Progress you can see',
    body: 'Score trends, weakest dimensions and topics to revisit. Riley brings your weak areas back in the next interview.',
  },
  {
    icon: ShieldCheck,
    title: 'Private and safe',
    body: 'Audio is never recorded, you can delete everything in one click, and abusive sessions end immediately.',
  },
];

const METRICS = [
  { value: '0.98', label: 'Retrieval recall@3', note: 'hybrid search, 52 labelled queries' },
  { value: '4 ms', label: 'Median retrieval latency', note: 'same benchmark' },
  { value: '84', label: 'Curated questions', note: 'with rubric reference points' },
  { value: '6', label: 'Rubric dimensions', note: 'per interview type' },
];

export default function LandingPage() {
  const { user, ready } = useAuth();
  const signedIn = ready && !!user;

  return (
    <div className="min-h-screen bg-page">
      <header className="sticky top-0 z-30 border-b border-line bg-page/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" aria-label="RileyHire home">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-7 text-sm text-ink-2 md:flex" aria-label="Sections">
            <a href="#how" className="hover:text-ink">
              How it works
            </a>
            <a href="#features" className="hover:text-ink">
              Features
            </a>
            <a href="#measured" className="hover:text-ink">
              Measured
            </a>
          </nav>
          <div className="flex items-center gap-2">
            {signedIn ? (
              <LinkButton href="/dashboard" icon={ArrowRight}>
                Open dashboard
              </LinkButton>
            ) : (
              <>
                <LinkButton href="/login" variant="ghost" className="hidden sm:inline-flex">
                  Sign in
                </LinkButton>
                <LinkButton href="/register">Get started</LinkButton>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-line">
          <div className="bg-grid pointer-events-none absolute inset-0 opacity-70 [mask-image:radial-gradient(ellipse_at_top,black,transparent_65%)]" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-14 px-4 py-20 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:py-28">
            <div>
              <Badge tone="info" dot={false}>
                <Sparkles className="h-3 w-3" aria-hidden /> Voice-first interview practice
              </Badge>
              <h1 className="mt-5 text-4xl font-semibold leading-[1.08] tracking-tight text-ink sm:text-5xl lg:text-[56px]">
                Practise interviews out loud. Walk in ready.
              </h1>
              <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-2">
                Riley is a real-time AI interviewer that asks questions from your resume and the job description, follows up
                on what you actually said, and hands you a rubric-based scorecard.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <LinkButton href={signedIn ? '/targets' : '/register'} size="lg" icon={Mic}>
                  Start practising free
                </LinkButton>
                <LinkButton href="#how" size="lg" variant="secondary">
                  See how it works
                </LinkButton>
              </div>
              <p className="mt-5 text-sm text-ink-3">Behavioral, DSA and project deep-dive interviews. No audio is ever recorded.</p>
            </div>
            <HeroPreview />
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="scroll-mt-16 border-b border-line">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <SectionHeading eyebrow="How it works" title="From resume to scorecard in three steps" />
            <ol className="mt-12 grid gap-6 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="rounded-xl border border-line bg-surface p-6 shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="grid h-10 w-10 place-items-center rounded-lg bg-accent-soft text-accent">
                      <s.icon className="h-5 w-5" aria-hidden />
                    </span>
                    <span className="tabular text-sm font-medium text-ink-3">0{i + 1}</span>
                  </div>
                  <h3 className="mt-5 text-base font-semibold text-ink">{s.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-2">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="scroll-mt-16 border-b border-line bg-surface">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <SectionHeading eyebrow="Features" title="Built like a real interview, not a chatbot" />
            <div className="mt-12 grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <div key={f.title}>
                  <span className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-page text-ink">
                    <f.icon className="h-[18px] w-[18px]" aria-hidden />
                  </span>
                  <h3 className="mt-4 text-[15px] font-semibold text-ink">{f.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Measured */}
        <section id="measured" className="scroll-mt-16 border-b border-line">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <SectionHeading
              eyebrow="Measured, not guessed"
              title="Every turn is timed. Every claim is benchmarked."
              body="Per-stage latency (speech-to-text, retrieval, first token, first audio) is recorded on every reply, and retrieval quality comes from a labelled benchmark."
            />
            <dl className="mt-12 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
              {METRICS.map((m) => (
                <div key={m.label} className="bg-surface p-6">
                  <dt className="text-sm font-medium text-ink-2">{m.label}</dt>
                  <dd className="tabular mt-2 text-4xl font-semibold tracking-tight text-ink">{m.value}</dd>
                  <dd className="mt-1 text-xs text-ink-3">{m.note}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* CTA */}
        <section>
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <div className="relative overflow-hidden rounded-2xl bg-primary px-8 py-14 text-center sm:px-16">
              <div className="pointer-events-none absolute -top-24 left-1/2 h-64 w-[36rem] -translate-x-1/2 rounded-full bg-[#2563eb] opacity-30 blur-3xl" />
              <BarChart3 className="relative mx-auto h-8 w-8 text-primary-ink opacity-80" aria-hidden />
              <h2 className="relative mt-4 text-3xl font-semibold tracking-tight text-primary-ink">Your next interview is a practice run away.</h2>
              <p className="relative mx-auto mt-3 max-w-xl text-primary-ink opacity-70">
                Set up a target in a minute and have your first scored conversation with Riley today.
              </p>
              <div className="relative mt-8 flex justify-center">
                <Link
                  href={signedIn ? '/targets' : '/register'}
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary-ink px-5 text-[15px] font-medium text-primary transition hover:opacity-90"
                >
                  Start practising <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-ink-3 sm:px-6">
          <Logo size={24} />
          <p>Real-time voice built on LiveKit, Deepgram and open models.</p>
          <a href="https://github.com/Anshul1734/RileyHire" className="hover:text-ink" target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}

function SectionHeading({ eyebrow, title, body }: { eyebrow: string; title: string; body?: string }) {
  return (
    <div className="max-w-2xl">
      <p className="text-sm font-medium text-accent">{eyebrow}</p>
      <h2 className="mt-2 text-3xl font-semibold tracking-tight text-ink">{title}</h2>
      {body && <p className="mt-3 text-[15px] leading-relaxed text-ink-2">{body}</p>}
    </div>
  );
}

/** A static preview of the interview room and scorecard (sample content, labelled as such). */
function HeroPreview() {
  return (
    <div className="relative" aria-label="Product preview with sample content" role="img">
      <div className="pointer-events-none absolute -inset-6 rounded-[28px] bg-[radial-gradient(closest-side,rgb(37_99_235/0.18),transparent)] blur-2xl" />
      <div className="relative overflow-hidden rounded-2xl border border-line bg-surface shadow-lg">
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <span className="h-2.5 w-2.5 rounded-full bg-surface-3" />
          <span className="h-2.5 w-2.5 rounded-full bg-surface-3" />
          <span className="h-2.5 w-2.5 rounded-full bg-surface-3" />
          <span className="ml-3 text-xs text-ink-3">Backend Engineer · Behavioral</span>
          <span className="tabular ml-auto rounded-md bg-surface-2 px-2 py-0.5 text-xs text-ink-2">12:48 left</span>
        </div>
        <div className="grid sm:grid-cols-[200px_1fr]">
          <div className="flex flex-col items-center justify-center gap-4 border-b border-line p-6 sm:border-b-0 sm:border-r">
            <div className="relative grid h-28 w-28 place-items-center">
              <span className="orb-ripple absolute inset-2 rounded-full" />
              <div className="orb h-24 w-24 rounded-full" data-state="listening" />
            </div>
            <p className="text-sm font-medium text-ink">Riley is listening</p>
          </div>
          <div className="space-y-4 p-5">
            <PreviewLine who="Riley" text="You mentioned migrating to Kafka. What made you choose it over a simple queue?" />
            <PreviewLine who="You" text="We needed replay for failed events, so I benchmarked both with our real traffic…" />
            <div className="rounded-lg border border-line bg-page p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-ink">Sample scorecard</span>
                <span className="tabular text-ink-3">78 / 100</span>
              </div>
              <div className="mt-2.5 space-y-2">
                {[
                  ['Structure', 4],
                  ['Specificity', 3],
                  ['Impact', 4],
                ].map(([k, v]) => (
                  <div key={k as string} className="flex items-center gap-3 text-xs text-ink-2">
                    <span className="w-20">{k}</span>
                    <span className="flex flex-1 gap-[2px]">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <span
                          key={n}
                          className="h-1.5 flex-1 rounded-full"
                          style={{ background: n <= (v as number) ? 'var(--series-1)' : 'var(--surface-3)' }}
                        />
                      ))}
                    </span>
                    <span className="tabular w-6 text-right">{v}/5</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PreviewLine({ who, text }: { who: 'Riley' | 'You'; text: string }) {
  return (
    <div className="flex gap-2.5">
      {who === 'Riley' ? (
        <LogoMark size={24} />
      ) : (
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface-3 text-[10px] font-semibold text-ink-2">You</span>
      )}
      <p className="text-[13px] leading-relaxed text-ink-2">
        <span className="font-semibold text-ink">{who} </span>
        {text}
      </p>
    </div>
  );
}
