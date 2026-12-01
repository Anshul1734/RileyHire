import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from '@prometheus-io/client';
import type { Queue } from 'bullmq';

const LATENCY_BUCKETS_MS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 1000, 1250, 1500, 2000, 3000, 5000];

/** Prometheus metrics. Turn latency per stage is a core deliverable, so it is recorded on ingest of every agent event. */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  private readonly queues: Queue[] = [];

  readonly httpDuration = new Histogram({
    name: 'vic_http_request_duration_seconds',
    help: 'HTTP request duration',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [this.registry],
  });

  readonly turnStageLatency = new Histogram({
    name: 'vic_turn_stage_latency_ms',
    help: 'Voice turn latency per pipeline stage (stt, retrieval, llm_first_token, tts_first_audio, end_to_end)',
    labelNames: ['stage', 'pipeline'] as const,
    buckets: LATENCY_BUCKETS_MS,
    registers: [this.registry],
  });

  readonly bargeIns = new Counter({
    name: 'vic_barge_ins_total',
    help: 'Interviewer replies interrupted by the user',
    labelNames: ['pipeline'] as const,
    registers: [this.registry],
  });

  readonly retrievalLatency = new Histogram({
    name: 'vic_retrieval_latency_ms',
    help: 'Retrieval latency inside the API (embedding + vector search + optional rerank)',
    labelNames: ['collection', 'mode', 'outcome'] as const,
    buckets: [5, 10, 25, 50, 75, 100, 150, 200, 300, 400, 600, 1000, 2500],
    registers: [this.registry],
  });

  readonly llmTokens = new Counter({
    name: 'vic_llm_tokens_total',
    help: 'LLM token usage',
    labelNames: ['component', 'direction'] as const,
    registers: [this.registry],
  });

  readonly jobs = new Counter({
    name: 'vic_jobs_total',
    help: 'Background jobs by queue and outcome',
    labelNames: ['queue', 'outcome'] as const,
    registers: [this.registry],
  });

  readonly agentEvents = new Counter({
    name: 'vic_agent_events_total',
    help: 'Events received from the voice agent',
    labelNames: ['type', 'outcome'] as const,
    registers: [this.registry],
  });

  readonly sessionTransitions = new Counter({
    name: 'vic_session_transitions_total',
    help: 'Interview session state transitions',
    labelNames: ['to', 'reason'] as const,
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry, prefix: 'vic_' });
    const queues = this.queues;
    new Gauge({
      name: 'vic_queue_jobs',
      help: 'BullMQ jobs by queue and state (sampled on scrape)',
      labelNames: ['queue', 'state'] as const,
      registers: [this.registry],
      async collect() {
        this.reset();
        for (const queue of queues) {
          try {
            const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
            for (const [state, value] of Object.entries(counts)) this.set({ queue: queue.name, state }, value);
          } catch {
            // Redis unavailable: leave the gauge empty rather than failing the scrape.
          }
        }
      },
    });
  }

  registerQueue(queue: Queue): void {
    if (!this.queues.includes(queue)) this.queues.push(queue);
  }

  recordTurn(pipeline: string, m: {
    sttMs: number;
    retrievalMs?: number | null;
    llmFirstTokenMs: number;
    ttsFirstAudioMs: number;
    endToEndMs: number;
    bargeIn: boolean;
  }): void {
    this.turnStageLatency.observe({ stage: 'stt', pipeline }, m.sttMs);
    if (m.retrievalMs != null) this.turnStageLatency.observe({ stage: 'retrieval', pipeline }, m.retrievalMs);
    this.turnStageLatency.observe({ stage: 'llm_first_token', pipeline }, m.llmFirstTokenMs);
    this.turnStageLatency.observe({ stage: 'tts_first_audio', pipeline }, m.ttsFirstAudioMs);
    this.turnStageLatency.observe({ stage: 'end_to_end', pipeline }, m.endToEndMs);
    if (m.bargeIn) this.bargeIns.inc({ pipeline });
  }
}
