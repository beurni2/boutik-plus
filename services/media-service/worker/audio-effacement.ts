import { WorkerEntrypoint } from 'cloudflare:workers';
import { handleAudioEffacement, type MediaWorkerEnv } from './index.js';

/**
 * EFFACEMENT-VOIX-1 — a buyer's voice note is erased here, and only voice
 * notes are, reachable only through a service binding
 * (`entrypoint = "AudioEffacement"`). Its own file because Node cannot load
 * `cloudflare:workers`: the unit suites import `index.ts`, never this.
 */
export class AudioEffacement extends WorkerEntrypoint<MediaWorkerEnv> {
  override async fetch(request: Request): Promise<Response> {
    return handleAudioEffacement(request, this.env);
  }
}
