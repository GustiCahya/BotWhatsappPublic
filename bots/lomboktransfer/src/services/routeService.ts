import { getSupabaseClient } from '../clients/supabase.js';
import { config } from '../config.js';
import { getDatabase } from '../db/sqlite.js';

export interface RouteItem {
  id: string;
  name: string;
  origin: string;
  destination: string;
  base_price: number;
  estimated_duration_min: number | null;
  notes: string | null;
}

let cachedRoutes: RouteItem[] | null = null;
let lastCacheTime = 0;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export async function fetchActiveRoutes(forceRefresh = false): Promise<RouteItem[]> {
  const now = Date.now();
  if (!forceRefresh && cachedRoutes && now - lastCacheTime < CACHE_TTL_MS) {
    return cachedRoutes;
  }

  if (config.DEMO_MODE) {
    try {
      const db = getDatabase();
      const rows: any = db
        .prepare('SELECT id, name, origin, destination, base_price, estimated_duration_min, notes FROM routes_catalog WHERE is_active = 1 ORDER BY base_price ASC')
        .all();
      cachedRoutes = rows as RouteItem[];
      lastCacheTime = now;
      return cachedRoutes;
    } catch (err: any) {
      console.error('❌ [RouteService-Demo] SQLite error fetching routes:', err.message);
      if (cachedRoutes) return cachedRoutes;
      return [];
    }
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('routes')
    .select('id, name, origin, destination, base_price, estimated_duration_min, notes')
    .eq('is_active', true)
    .order('base_price', { ascending: true });

  if (error) {
    console.error('❌ [RouteService] Error fetching routes from Supabase:', error);
    if (cachedRoutes) return cachedRoutes; // fallback to stale cache if available
    return [];
  }

  cachedRoutes = data as RouteItem[];
  lastCacheTime = now;
  return cachedRoutes;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Check if location is Lombok Airport (BIL / LOP) */
export function isAirport(place: string): boolean {
  const p = place.toLowerCase();
  return p.includes('airport') || p.includes('bil') || p.includes('lop') || p.includes('bandara') || p.includes('praya');
}

/** Check if location is Gili Islands */
export function isGili(place: string): boolean {
  const p = place.toLowerCase();
  return p.includes('gili') || p.includes('trawangan') || p.includes('air') || p.includes('meno');
}

export async function searchRoute(originQuery: string, destinationQuery: string): Promise<{
  exactMatch: RouteItem | null;
  closeMatches: RouteItem[];
}> {
  const allRoutes = await fetchActiveRoutes();
  const originNorm = normalize(originQuery);
  const destNorm = normalize(destinationQuery);
  const originIsAir = isAirport(originQuery);
  const destIsAir = isAirport(destinationQuery);

  let exactMatch: RouteItem | null = null;
  const closeMatches: RouteItem[] = [];

  for (const r of allRoutes) {
    const rOriginNorm = normalize(r.origin);
    const rDestNorm = normalize(r.destination);
    const rOriginIsAir = isAirport(r.origin);
    const rDestIsAir = isAirport(r.destination);

    // Forward check (Origin -> Destination)
    const forwardOriginMatches =
      (originIsAir && rOriginIsAir) ||
      rOriginNorm.includes(originNorm) ||
      originNorm.includes(rOriginNorm);

    const forwardDestMatches =
      (destIsAir && rDestIsAir) ||
      rDestNorm.includes(destNorm) ||
      destNorm.includes(rDestNorm);

    // Reverse check (Destination -> Origin, e.g. Tetebatu to Airport matches Airport to Tetebatu)
    const reverseOriginMatches =
      (originIsAir && rDestIsAir) ||
      rDestNorm.includes(originNorm) ||
      originNorm.includes(rDestNorm);

    const reverseDestMatches =
      (destIsAir && rOriginIsAir) ||
      rOriginNorm.includes(destNorm) ||
      destNorm.includes(rOriginNorm);

    if (forwardOriginMatches && forwardDestMatches) {
      if (!exactMatch) {
        exactMatch = r;
      }
      closeMatches.push(r);
    } else if (reverseOriginMatches && reverseDestMatches) {
      if (!exactMatch) {
        exactMatch = r;
      }
      closeMatches.push(r);
    } else if (forwardOriginMatches || forwardDestMatches || reverseOriginMatches || reverseDestMatches) {
      closeMatches.push(r);
    }
  }

  return { exactMatch, closeMatches: closeMatches.slice(0, 5) };
}

export function calculateNightSurcharge(basePrice: number, pickupTime?: string): {
  isNight: boolean;
  surchargeAmount: number;
  finalPrice: number;
  note: string;
} {
  if (!pickupTime) {
    return { isNight: false, surchargeAmount: 0, finalPrice: basePrice, note: '' };
  }

  const [hoursStr, minutesStr] = pickupTime.split(':');
  const hour = parseInt(hoursStr, 10);

  // Night surcharge applies to pickups between 23:00 and 05:00 WITA (20% surcharge)
  const isNight = !isNaN(hour) && (hour >= 23 || hour < 5);
  const surchargeAmount = isNight ? Math.round(basePrice * 0.2) : 0;
  const finalPrice = basePrice + surchargeAmount;

  return {
    isNight,
    surchargeAmount,
    finalPrice,
    note: isNight ? 'Includes 20% night surcharge for pickups between 23:00 - 05:00' : '',
  };
}

