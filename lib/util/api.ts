import { NextResponse } from "next/server";

export function parseLatLon(searchParams: URLSearchParams): { lat: number; lon: number } | null {
  const lat = Number(searchParams.get("lat"));
  const lon = Number(searchParams.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

export function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

/**
 * JSON response for public, location-keyed data: lets Vercel's CDN serve
 * repeat requests without invoking the function at all (Fluid Active CPU
 * is the scarce resource on the free tier — see the Nov 2026 usage
 * warning). Browsers always revalidate (max-age=0); the CDN serves its
 * copy for sMaxAgeSec, then may serve stale while revalidating, so a
 * burst of identical requests costs ~one function run per window.
 */
export function cachedJson(data: unknown, sMaxAgeSec: number, swrSec = 3600) {
  return NextResponse.json(data, {
    headers: {
      "Cache-Control": `public, max-age=0, s-maxage=${sMaxAgeSec}, stale-while-revalidate=${swrSec}`,
    },
  });
}

export function serverError(err: unknown) {
  const message = err instanceof Error ? err.message : "Unknown error";
  return NextResponse.json({ error: message }, { status: 502 });
}
