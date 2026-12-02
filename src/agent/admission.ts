export interface QueueBlock {
  type: string;
  message: string;
}

export type AdmissionResult =
  | { type: 'ready' }
  | { type: 'blocked'; block: QueueBlock }
  | { type: 'rejected'; error: unknown };

export interface AdmissionContext {
  input: string;
  signal: AbortSignal;
}

export type RunAdmission = (
  context: AdmissionContext,
) => AdmissionResult | Promise<AdmissionResult>;
