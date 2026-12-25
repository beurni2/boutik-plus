// NEGATIVE FIXTURE (web-artifact-checks) — a page that carries the retired E1
// root's demo data. The check must refuse it.
export const statut = "correction_en_cours";
navigator.serviceWorker.register("/sw.js");
// the supplier's page tells where in its own files it stopped, as the real one does (web-artifact-checks reads this pattern)
export const places = /[\w-]{1,51}-[0-9a-f]{8,64}\.js:\d{1,7}:\d{1,7}/g;
