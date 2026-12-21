import { WorkerEntrypoint } from 'cloudflare:workers';
import { handlePhotoDepot, type MediaWorkerEnv } from './index.js';

/**
 * A photograph, a clip or a vignette is dropped here by a bound service, and a
 * dropped one is claimed here (`entrypoint = "PhotoDepot"`). Its own file
 * because Node cannot load `cloudflare:workers`: the unit suites import
 * `index.ts`, never this.
 */
export class PhotoDepot extends WorkerEntrypoint<MediaWorkerEnv> {
  override async fetch(request: Request): Promise<Response> {
    return handlePhotoDepot(request, this.env);
  }
}
