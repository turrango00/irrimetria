// SW propio del panel: toma el control de /panel/ para que el SW de la app de
// instaladores (que cachea todo) no sirva versiones viejas del panel. Todo va a la red.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
