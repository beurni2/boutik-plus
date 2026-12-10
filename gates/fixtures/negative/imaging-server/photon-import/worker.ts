// NEGATIVE FIXTURE: image work on the server — the imaging-architecture gate MUST fail on this file. Never import this.
import { PhotonImage } from '@cf-wasm/photon';
export const decode = (bytes: Uint8Array) => PhotonImage.new_from_byteslice(bytes);
