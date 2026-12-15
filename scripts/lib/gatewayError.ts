// @effect-diagnostics-next-line extendsNativeError:off - This standalone Promise API does not use an Effect failure channel.
export class GatewayError extends Error {
  readonly notSubmitted: boolean;
  readonly status: number;
  constructor(status: number, message: string, notSubmitted = true) {
    super(message);
    this.status = status;
    this.notSubmitted = notSubmitted;
  }
}
