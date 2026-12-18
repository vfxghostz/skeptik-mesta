import worker from '../skepticproof/worker/src/index.js';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const route = url.searchParams.get('route') || url.pathname.replace(/^\/api\/proof\/?/, '');
    url.pathname = '/' + route.replace(/^\/+/, '');
    url.searchParams.delete('route');
    const origin = new URL(request.url).origin;
    const env = {
      CATALOG_FALLBACK: true,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GEMINI_MODEL: process.env.GEMINI_MODEL,
      TAVILY_API_KEY: process.env.TAVILY_API_KEY,
      ALLOWED_ORIGINS: [origin, process.env.SKEPTICPROOF_ALLOWED_ORIGINS].filter(Boolean).join(','),
    };
    return worker.fetch(new Request(url, request), env, {});
  },
};
