import { WorkerEntrypoint } from 'cloudflare:workers';
import { handleAudioDepot, type MediaWorkerEnv } from './index.js';

/**
 * A buyer's voice note is dropped here by a bound service, and only voice
 * notes are (`entrypoint = "AudioDepot"`). Its own file because Node cannot
 * load `cloudflare:workers`: the unit suites import `index.ts`, never this.
 */
export class AudioDepot extends WorkerEntrypoint<MediaWorkerEnv> {
  override async fetch(request: Request): Promise<Response> {
    return handleAudioDepot(request, this.env);
  }
}
