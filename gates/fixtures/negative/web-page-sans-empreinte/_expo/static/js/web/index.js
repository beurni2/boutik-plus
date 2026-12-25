// NEGATIVE FIXTURE (ECRAN-ARRETE-1) — a clean page whose own file has no hash in
// its name: the pattern below does not know it. The check must refuse it.
navigator.serviceWorker.register("/sw.js");
export const places = /[\w-]{1,51}-[0-9a-f]{8,64}\.js:\d{1,7}:\d{1,7}/g;
