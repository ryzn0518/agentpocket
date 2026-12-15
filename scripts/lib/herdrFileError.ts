export class FileError extends Error {
  readonly notSubmitted = true;
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
