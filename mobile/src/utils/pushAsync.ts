export class PushStepError extends Error {
  constructor(public readonly step: string, public readonly code: 'PUSH_TIMEOUT' | 'PUSH_CANCELLED' | 'PUSH_STORAGE_BUSY') { super(code); }
}
export function bounded<T>(step: string, action: () => Promise<T>, timeoutMs = 8000, signal?: AbortSignal, valid: () => boolean = () => true, late?: (value: T) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted || !valid()) { reject(new PushStepError(step, 'PUSH_CANCELLED')); return; }
    let ended = false;
    const finish = (callback: () => void) => { if (ended) return; ended = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel); callback(); };
    const cancel = () => finish(() => reject(new PushStepError(step, 'PUSH_CANCELLED')));
    const timer = setTimeout(() => finish(() => reject(new PushStepError(step, 'PUSH_TIMEOUT'))), Math.max(1, timeoutMs));
    signal?.addEventListener('abort', cancel, { once: true });
    Promise.resolve().then(() => {
      if (signal?.aborted || !valid()) throw new PushStepError(step, 'PUSH_CANCELLED');
      return action();
    }).then(value => {
      if (ended) { late?.(value); return; }
      finish(() => signal?.aborted || !valid() ? reject(new PushStepError(step, 'PUSH_CANCELLED')) : resolve(value));
    }, reason => finish(() => reject(reason)));
  });
}
