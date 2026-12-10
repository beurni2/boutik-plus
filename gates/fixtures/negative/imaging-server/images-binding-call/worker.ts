// NEGATIVE FIXTURE: image work on the server — the imaging-architecture gate MUST fail on this file. Never import this.
export const look = (env: { IMAGES: { info: (s: ReadableStream) => Promise<unknown> } }, body: ReadableStream) =>
  env.IMAGES.info(body);
