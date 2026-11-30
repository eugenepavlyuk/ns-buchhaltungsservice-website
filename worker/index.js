// Worker-Einstieg: /api/contact wird hier verarbeitet, alles andere liefert die statischen Dateien aus.
import { handleContact } from './contact.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/contact') return handleContact(request, env);
    return env.ASSETS.fetch(request);
  },
};
