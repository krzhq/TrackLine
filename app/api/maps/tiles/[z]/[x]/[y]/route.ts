import { NextResponse } from 'next/server';

export async function GET(_request: Request, { params }: { params: Promise<{ z: string; x: string; y: string }> }) {
  const coordinates = await params;
  if (!Object.values(coordinates).every(value => /^\d{1,7}$/.test(value))) return new NextResponse(null, { status: 400 });
  const z = Number(coordinates.z), x = Number(coordinates.x), y = Number(coordinates.y);
  if (z > 19 || x >= 2 ** z || y >= 2 ** z) return new NextResponse(null, { status: 400 });
  const key = process.env.DGIS_API_KEY || process.env['2GIS_API_KEY'];
  if (!key) return NextResponse.json({ error: 'Карта временно недоступна.' }, { status: 503 });
  try {
    const endpoint = new URL(`https://tile0.maps.2gis.com/v2/tiles/online_sd/${z}/${x}/${y}.png`);
    endpoint.searchParams.set('key', key);
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return NextResponse.json({ error: 'Карта временно недоступна.' }, { status: 502 });
    return new NextResponse(await response.arrayBuffer(), {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch {
    return NextResponse.json({ error: 'Карта временно недоступна.' }, { status: 502 });
  }
}
