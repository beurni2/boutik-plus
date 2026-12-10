// NEGATIVE FIXTURE: one line per server image or model call — the
// imaging-architecture gate MUST fail on every line. Never import this.
type Env = { AI: { run: (m: string, i: unknown) => Promise<unknown> }; IMAGES: { input: (s: ReadableStream) => unknown; info: (s: ReadableStream) => Promise<unknown> } };
export const redimensionne = (url: string) => fetch(url, { cf: { image: { width: 640 } } });
export const option = (init: { cf: { image?: unknown } }) => init.cf.image;
export const etiquette = (env: Env, image: number[]) => env.AI.run('@cf/microsoft/resnet-50', { image });
export const regarde = (env: Env, body: ReadableStream) => env.IMAGES.info(body);
