import { JOB_STATUSES, isTerminalStatus as sharedIsTerminal, type JobStatus } from '@filmo/shared';

/** Narrow an arbitrary string to a JobStatus, defaulting to UPLOADED. */
export function toJobStatusSafe(value: string): JobStatus {
  return (JOB_STATUSES as readonly string[]).includes(value) ? (value as JobStatus) : 'UPLOADED';
}

export const isTerminalStatus = sharedIsTerminal;
