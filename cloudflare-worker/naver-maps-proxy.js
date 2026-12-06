/**
 * Second Brain OS — Naver Maps API (Geocoding + Directions 5) CORS Proxy
 * Cloudflare Workers 무료 플랜 (일 10만 건 무료, 0원)
 *
 * [배포 방법 - 3분 컷]
 * 1. https://dash.cloudflare.com 무료 가입 → Workers & Pages → Create Worker
 * 2. 이 파일 내용을 그대로 붙여넣고 Deploy 클릭
 * 3. Worker Settings → Variables and Secrets → Add:
 *    - NCP_KEY_ID     : 네이버 클라우드 플랫폼 Maps Client ID
 *    - NCP_KEY_SECRET : 네이버 클라우드 플랫폼 Maps Client Secret (Encrypt 체크)
 * 4. 발급된 Worker 주소 (예: https://naver-route-proxy.xxx.workers.dev)를
 *    세컨드 브레인 [오늘 일정 루트] 위젯 → ⚙️ 설정 → 프록시 URL에 붙여넣으면 완료!
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json; charset=utf-8'
};

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const keyId = env.NCP_KEY_ID || '';
    const keySecret = env.NCP_KEY_SECRET || '';
    if (!keyId || !keySecret) {
      return new Response(
        JSON.stringify({ error: 'NCP_KEY_ID / NCP_KEY_SECRET 환경변수를 설정해 주세요.' }),
        { status: 500, headers: CORS_HEADERS }
      );
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    const ncpHeaders = {
      'x-ncp-apigw-api-key-id': keyId,
      'x-ncp-apigw-api-key': keySecret,
      Accept: 'application/json'
    };

    try {
      // 1) 주소/장소 → 위경도 좌표 변환 (Geocoding)
      if (path === '/geocode') {
        const query = url.searchParams.get('query') || '';
        if (!query.trim()) {
          return new Response(JSON.stringify({ error: 'query required' }), { status: 400, headers: CORS_HEADERS });
        }
        const apiUrl = `https://maps.apigw.ntruss.com/map-geocode/v2/geocode?query=${encodeURIComponent(query)}`;
        const resp = await fetch(apiUrl, { headers: ncpHeaders });
        const body = await resp.text();
        return new Response(body, { status: resp.status, headers: CORS_HEADERS });
      }

      // 2) 실제 도로 자동차 경로 + 소요시간/거리 (Directions 5, 최대 경유지 5개)
      if (path === '/directions') {
        const start = url.searchParams.get('start') || '';
        const goal = url.searchParams.get('goal') || '';
        const waypoints = url.searchParams.get('waypoints') || '';
        const option = url.searchParams.get('option') || 'traoptimal';
        if (!start || !goal) {
          return new Response(JSON.stringify({ error: 'start and goal required (lng,lat)' }), { status: 400, headers: CORS_HEADERS });
        }
        const qs = new URLSearchParams({ start, goal, option });
        if (waypoints) qs.set('waypoints', waypoints);
        const apiUrl = `https://maps.apigw.ntruss.com/map-direction/v1/driving?${qs.toString()}`;
        const resp = await fetch(apiUrl, { headers: ncpHeaders });
        const body = await resp.text();
        return new Response(body, { status: resp.status, headers: CORS_HEADERS });
      }

      // Health check
      return new Response(
        JSON.stringify({ ok: true, service: 'second-brain-naver-maps-proxy', endpoints: ['/geocode', '/directions'] }),
        { status: 200, headers: CORS_HEADERS }
      );
    } catch (err) {
      return new Response(
        JSON.stringify({ error: String(err?.message || err) }),
        { status: 502, headers: CORS_HEADERS }
      );
    }
  }
};
