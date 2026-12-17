/**
 * Wraps bytes in a Blob. Since TypeScript 5.9 the DOM types reject a plain Uint8Array, which could
 * sit on a SharedArrayBuffer; ours never do.
 */
export const bytesBlob = (bytes: Uint8Array, type?: string): Blob =>
  new Blob([bytes as Uint8Array<ArrayBuffer>], type ? { type } : undefined);
