import type { InterviewType } from '@vic/contracts';
import type { JudgeOutput } from '../scoring/rubrics.js';

export interface TranscriptLine {
  speaker: 'USER' | 'INTERVIEWER';
  text: string;
  /** Reference points for a bank question the interviewer asked on this turn. */
  rubricHints?: string[];
}

export interface JudgeInput {
  interviewType: InterviewType;
  role: string;
  company: string | null;
  transcript: TranscriptLine[];
}

export interface JudgeResult {
  output: JudgeOutput;
  model: string;
  usage: { inputTokens: number; outputTokens: number };
}

/** The LLM operations the API performs. The interviewer LLM lives in the Python agent. */
export interface LlmBackend {
  readonly name: string;
  judge(input: JudgeInput): Promise<JudgeResult>;
  /** Returns candidate indices, most relevant first. */
  rerank(query: string, passages: string[]): Promise<number[]>;
}
