// NEGATIVE FIXTURE: image work on the server — the imaging-architecture gate MUST fail on this file. Never import this.
export const shrink = (url: string) => fetch(url, { cf: { image: { width: 640 } } });
