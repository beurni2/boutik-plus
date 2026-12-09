// NEGATIVE FIXTURE: image work on the server — the imaging-architecture gate MUST fail on this file. Never import this.
import sharp from 'sharp';
export const shrink = (bytes: Buffer) => sharp(bytes).resize(640).toBuffer();
