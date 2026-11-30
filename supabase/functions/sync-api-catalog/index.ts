import { notifyAdminSafely } from '../_shared/alerts.ts';
import { syncApiCatalog } from '../_shared/catalog.ts';
import { cronAuthorized } from '../_shared/cron.ts';
import { createStore } from '../_shared/store.ts';

Deno.serve(async (request: Request) => {
  if (!cronAuthorized(request)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  if (request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method not allowed' }, { status: 405 });
  }
  try {
    const store = createStore();
    const result = await syncApiCatalog(store);
    if (result.alerts.length > 0) {
      await notifyAdminSafely(`Alerta do catálogo de consultas:\n${result.alerts.join('\n')}`);
    }
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await notifyAdminSafely(`Falha ao sincronizar catálogo de consultas: ${message}`);
    return Response.json({ ok: false, error: message }, { status: 502 });
  }
});
