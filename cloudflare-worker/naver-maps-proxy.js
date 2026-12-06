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
      // 1) 주소/장소 → 위경도 좌표 변환 (Geocoding + 상호명/카페 검색 폴백)
      if (path === '/geocode') {
        const query = url.searchParams.get('query') || '';
        if (!query.trim()) {
          return new Response(JSON.stringify({ error: 'query required' }), { status: 400, headers: CORS_HEADERS });
        }
        const apiUrl = `https://maps.apigw.ntruss.com/map-geocode/v2/geocode?query=${encodeURIComponent(query)}`;
        const resp = await fetch(apiUrl, { headers: ncpHeaders });
        const data = await resp.json().catch(() => null);
        if (resp.ok && Array.isArray(data?.addresses) && data.addresses.length > 0) {
          return new Response(JSON.stringify(data), { status: 200, headers: CORS_HEADERS });
        }

        // 상호명/카페명 폴백 A: 카카오 로컬 키워드 검색 (KAKAO_REST_API_KEY 설정 시, 일 10만 건 무료)
        if (env.KAKAO_REST_API_KEY) {
          const kResp = await fetch(
            `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(query)}&size=1`,
            { headers: { Authorization: `KakaoAK ${env.KAKAO_REST_API_KEY}` } }
          );
          if (kResp.ok) {
            const kData = await kResp.json().catch(() => null);
            const doc = kData?.documents?.[0];
            if (doc && doc.x && doc.y) {
              return new Response(JSON.stringify({
                status: 'OK',
                addresses: [{
                  x: String(doc.x),
                  y: String(doc.y),
                  roadAddress: doc.road_address_name || doc.address_name || doc.place_name || query,
                  jibunAddress: doc.address_name || ''
                }]
              }), { status: 200, headers: CORS_HEADERS });
            }
          }
        }

        // 상호명/카페명 폴백 B: 네이버 개발자센터 지역 검색 (NAVER_SEARCH_CLIENT_ID/SECRET 설정 시, 일 2.5만 건 무료)
        if (env.NAVER_SEARCH_CLIENT_ID && env.NAVER_SEARCH_CLIENT_SECRET) {
          const nResp = await fetch(
            `https://openapi.naver.com/v1/search/local.json?query=${encodeURIComponent(query)}&display=1`,
            {
              headers: {
                'X-Naver-Client-Id': env.NAVER_SEARCH_CLIENT_ID,
                'X-Naver-Client-Secret': env.NAVER_SEARCH_CLIENT_SECRET
              }
            }
          );
          if (nResp.ok) {
            const nData = await nResp.json().catch(() => null);
            const item = nData?.items?.[0];
            const roadAddr = item?.roadAddress || item?.address || '';
            if (roadAddr) {
              const g2 = await fetch(
                `https://maps.apigw.ntruss.com/map-geocode/v2/geocode?query=${encodeURIComponent(roadAddr)}`,
                { headers: ncpHeaders }
              );
              if (g2.ok) {
                return new Response(await g2.text(), { status: 200, headers: CORS_HEADERS });
              }
            }
          }
        }

        return new Response(JSON.stringify(data || { addresses: [] }), { status: resp.status, headers: CORS_HEADERS });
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
