import { WorkerEntrypoint } from 'cloudflare:workers';
import { handlePreuveCoursier, type MediaWorkerEnv } from './index.js';

/**
 * A Séra rider's photograph is dropped here by Séra's bound delivery service,
 * and only a photograph is (`entrypoint = "PreuveCoursier"`). Its own file
 * because Node cannot load `cloudflare:workers`: the unit suites import
 * `index.ts`, never this.
 */
export class PreuveCoursier extends WorkerEntrypoint<MediaWorkerEnv> {
  override async fetch(request: Request): Promise<Response> {
    return handlePreuveCoursier(request, this.env);
  }
}
