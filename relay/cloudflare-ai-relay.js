/**
 * Cloudflare Workers AI 중계 Worker (배포자가 한 번만 올림)
 *
 * 왜 필요한가: api.cloudflare.com 은 브라우저에서 직접 부르는 것(CORS)을 막는다.
 * 이 Worker 는 정해진 두 경로만 그대로 전달하고 CORS 헤더만 붙인다.
 * - 사용자의 토큰은 요청마다 Authorization 헤더로 지나갈 뿐, 저장·기록하지 않는다.
 * - 요금·한도는 각 사용자 본인 Cloudflare 계정에서 차감된다(배포자 부담 없음).
 * - 이 Worker 자체 호출은 배포자 계정의 Workers 무료 한도(하루 10만 요청)를 쓴다.
 *
 * 환경 변수(Settings › Variables):
 *   ALLOWED_ORIGINS = https://smartestju6493-boop.github.io   (쉼표로 여러 개 가능)
 */
const ALLOWED_PATH = /^\/client\/v4\/accounts\/[0-9a-f]{32}\/ai\/(v1\/chat\/completions|models\/search)$/i;

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const okOrigin = allowed.includes(origin);
    const cors = {
      "Access-Control-Allow-Origin": okOrigin ? origin : "null",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Expose-Headers": "retry-after",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };

    if (!okOrigin) return new Response("origin not allowed", { status: 403, headers: cors });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    if (!ALLOWED_PATH.test(url.pathname) || !["GET", "POST"].includes(request.method))
      return new Response("not found", { status: 404, headers: cors });
    const auth = request.headers.get("Authorization");
    if (!auth) return new Response("missing token", { status: 401, headers: cors });

    const upstream = await fetch(`https://api.cloudflare.com${url.pathname}${url.search}`, {
      method: request.method,
      headers: { Authorization: auth, "Content-Type": request.headers.get("Content-Type") || "application/json" },
      body: request.method === "POST" ? request.body : undefined,
    });

    const headers = new Headers(cors);
    for (const h of ["Content-Type", "retry-after"]) {
      const v = upstream.headers.get(h);
      if (v) headers.set(h, v);
    }
    // 스트리밍 응답(SSE)도 그대로 흘려보낸다
    return new Response(upstream.body, { status: upstream.status, headers });
  },
};
