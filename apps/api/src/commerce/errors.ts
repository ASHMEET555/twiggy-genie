export class CommerceError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(status: number, code: string, message: string, retryable = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }

  toBody(): {
    ok: false;
    error: { code: string; message: string; retryable: boolean };
  } {
    return {
      ok: false,
      error: { code: this.code, message: this.message, retryable: this.retryable },
    };
  }
}

export function commerceFail(
  status: number,
  code: string,
  message: string,
  retryable = false,
): never {
  throw new CommerceError(status, code, message, retryable);
}
