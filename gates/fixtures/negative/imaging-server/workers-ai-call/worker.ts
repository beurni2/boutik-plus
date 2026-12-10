// NEGATIVE FIXTURE: image work on the server — the imaging-architecture gate MUST fail on this file. Never import this.
export const label = (env: { AI: { run: (m: string, i: unknown) => Promise<unknown> } }, image: number[]) =>
  env.AI.run('@cf/microsoft/resnet-50', { image });
