// Open-Meteo client — free, no API key, no rate-limit auth required.
// Backs FC-01/02/03/04/11 and (via freezing_level_height) part of FC-10.
// Docs: https://open-meteo.com/en/docs

import type {
  AirQuality,
  DailyForecastDay,
  ElevationResponse,
  ForecastResponse,
  HistoricalDay,
  HourlyForecastPoint,
} from "@/lib/models/types";

const FORECAST_BASE = "https://api.open-meteo.com/v1/forecast";
const ELEVATION_BASE = "https://api.open-meteo.com/v1/elevation";
const AIR_QUALITY_BASE = "https://air-quality-api.open-meteo.com/v1/air-quality";
const ARCHIVE_BASE = "https://archive-api.open-meteo.com/v1/archive";

const HOURLY_PARAMS = [
  "temperature_2m",
  "relative_humidity_2m",
  "precipitation",
  "snowfall",
  "wind_speed_10m",
  "wind_gusts_10m",
  "wind_direction_10m",
  "weather_code",
  "freezing_level_height",
  "cloud_cover",
  "precipitation_probability",
  "visibility",
].join(",");

const DAILY_PARAMS = [
  "temperature_2m_max",
  "temperature_2m_min",
  "precipitation_sum",
  "snowfall_sum",
  "wind_speed_10m_max",
  "wind_gusts_10m_max",
  "wind_direction_10m_dominant",
  "weather_code",
  "sunrise",
  "sunset",
  "cloud_cover_mean",
  "precipitation_probability_max",
  "sunshine_duration",
].join(",");

interface OpenMeteoForecastRaw {
  utc_offset_seconds: number;
  /** meters — the elevation the point forecast was downscaled to (Open-Meteo's own DEM when no override is passed) */
  elevation: number;
  hourly: {
    time: string[];
    temperature_2m: number[];
    relative_humidity_2m: number[];
    precipitation: number[];
    snowfall: number[];
    wind_speed_10m: number[];
    wind_gusts_10m: number[];
    wind_direction_10m: number[];
    weather_code: number[];
    freezing_level_height: number[];
    cloud_cover: (number | null)[];
    precipitation_probability: (number | null)[];
    visibility: (number | null)[];
  };
  daily: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_sum: number[];
    snowfall_sum: number[];
    wind_speed_10m_max: number[];
    wind_gusts_10m_max: number[];
    wind_direction_10m_dominant: number[];
    weather_code: number[];
    sunrise: string[];
    sunset: string[];
    cloud_cover_mean: (number | null)[];
    precipitation_probability_max: (number | null)[];
    /** seconds */
    sunshine_duration: (number | null)[];
  };
}

/**
 * Retries on 429/5xx with backoff. Added after live testing hit a real,
 * *sustained* 429 from Open-Meteo's free tier under this app's own
 * cumulative testing volume — a single retry wasn't enough to ride out a
 * burst, so this backs off twice (750ms, then 1.5s) before giving up.
 * This is what a "free API, no key" tier actually costs: no guaranteed
 * headroom, and a shared-egress-IP environment can hit it faster than a
 * normal deployment would (see ARCHITECTURE.md). `app/location/error.tsx`
 * is the last line of defense if all retries are exhausted — every
 * caller should also `.catch()` non-critical calls on top of this.
 */
async function fetchJson<T>(url: string, revalidateSec = 900): Promise<T> {
  const backoffsMs = [750, 1500];
  let lastStatus = 0;

  for (let attempt = 0; attempt <= backoffsMs.length; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, backoffsMs[attempt - 1]));
    const res = await fetch(url, { next: { revalidate: revalidateSec } }); // default 15 min cache — stay well under any fair-use ceiling
    if (res.ok) return res.json() as Promise<T>;
    lastStatus = res.status;
    if (res.status !== 429 && res.status < 500) break; // don't retry genuine client errors (4xx other than 429)
  }

  throw new Error(`Open-Meteo request failed (${lastStatus}) after retries: ${url}`);
}

export async function getForecast(lat: number, lon: number): Promise<ForecastResponse> {
  const url =
    `${FORECAST_BASE}?latitude=${lat}&longitude=${lon}` +
    `&hourly=${HOURLY_PARAMS}&daily=${DAILY_PARAMS}` +
    `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
    `&timezone=auto&forecast_days=16`;

  const raw = await fetchJson<OpenMeteoForecastRaw>(url);

  const hourly: HourlyForecastPoint[] = raw.hourly.time.map((time, i) => ({
    time,
    temperatureF: raw.hourly.temperature_2m[i],
    relativeHumidityPct: raw.hourly.relative_humidity_2m[i],
    precipitationIn: raw.hourly.precipitation[i],
    snowfallIn: raw.hourly.snowfall[i],
    windSpeedMph: raw.hourly.wind_speed_10m[i],
    windGustMph: raw.hourly.wind_gusts_10m[i],
    windDirectionDeg: raw.hourly.wind_direction_10m[i],
    weatherCode: raw.hourly.weather_code[i],
    // No unit conversion here: Open-Meteo ties freezing_level_height's unit
    // to the imperial/metric params on this request. Live-verified via
    // hourly_units.freezing_level_height in the raw response — with
    // temperature_unit=fahrenheit set (as this request always does), it
    // comes back already in feet, not meters. Multiplying by 3.28084 here
    // (an easy mistake — every *other* height/elevation conversion in this
    // file legitimately needs it, since getElevation() hits a separate,
    // always-metric endpoint) silently ~3.3x'd every freezing-level
    // reading; caught via a wildly implausible 51,990 ft "snow line" in
    // the new per-day forecast table.
    freezingLevelFt: Math.round(raw.hourly.freezing_level_height[i]),
    cloudCoverPct: raw.hourly.cloud_cover?.[i] ?? null,
    precipProbabilityPct: raw.hourly.precipitation_probability?.[i] ?? null,
    visibilityMi: raw.hourly.visibility?.[i] != null ? raw.hourly.visibility[i]! / 1609.344 : null,
  }));

  const daily: DailyForecastDay[] = raw.daily.time.map((date, i) => ({
    date,
    tempMaxF: raw.daily.temperature_2m_max[i],
    tempMinF: raw.daily.temperature_2m_min[i],
    precipitationSumIn: raw.daily.precipitation_sum[i],
    snowfallSumIn: raw.daily.snowfall_sum[i],
    windSpeedMaxMph: raw.daily.wind_speed_10m_max[i],
    windGustMaxMph: raw.daily.wind_gusts_10m_max[i],
    windDirectionDominantDeg: raw.daily.wind_direction_10m_dominant[i],
    weatherCode: raw.daily.weather_code[i],
    sunrise: raw.daily.sunrise[i],
    sunset: raw.daily.sunset[i],
    cloudCoverMeanPct: raw.daily.cloud_cover_mean?.[i] ?? null,
    precipProbabilityMaxPct: raw.daily.precipitation_probability_max?.[i] ?? null,
    sunshineHours: raw.daily.sunshine_duration?.[i] != null ? raw.daily.sunshine_duration[i]! / 3600 : null,
  }));

  return {
    location: { lat, lon },
    generatedAt: new Date().toISOString(),
    hourly,
    daily,
    source: "open-meteo",
    modelElevationFt: Math.round(raw.elevation * 3.28084),
    utcOffsetSeconds: raw.utc_offset_seconds,
  };
}

/** FC-11: elevation for any point (backcountry pins), SRTM-based, global. */
export async function getElevation(lat: number, lon: number): Promise<ElevationResponse> {
  const url = `${ELEVATION_BASE}?latitude=${lat}&longitude=${lon}`;
  const raw = await fetchJson<{ elevation: number[] }>(url);
  const meters = raw.elevation[0];
  return {
    lat,
    lon,
    elevationFt: Math.round(meters * 3.28084),
    source: "open-meteo-elevation",
  };
}

/**
 * Open-Meteo's `timezone=auto` hourly times are local wall-clock strings
 * with no offset ("2026-10-13T09:00"). The server runs in UTC, so
 * `new Date(time)` reads them as UTC — off by the location's offset (6–7h
 * in Utah), which shifted "last N hours" windows into the future and
 * mixed forecast hours into "recent" totals. Anchor with
 * utc_offset_seconds instead (same as getOvernightSnowfallIn).
 */
function localTimeToEpochMs(time: string, utcOffsetSeconds: number): number {
  return new Date(`${time}Z`).getTime() - utcOffsetSeconds * 1000;
}

/**
 * Sum of hourly snowfall over (now - hoursBack, now] — past hours only.
 * Each hourly value is the total for the hour *ending* at its timestamp.
 */
function sumPastHours(hourly: { time: string[]; snowfall: number[] }, utcOffsetSeconds: number, hoursBack: number): number {
  const now = Date.now();
  const cutoff = now - hoursBack * 60 * 60 * 1000;
  return hourly.time.reduce((sum, time, i) => {
    const t = localTimeToEpochMs(time, utcOffsetSeconds);
    return t > cutoff && t <= now ? sum + (hourly.snowfall[i] ?? 0) : sum;
  }, 0);
}

/**
 * SNOW-02 input: recent hourly temp + snowfall, for the trail-conditions
 * heuristic (time since last snow, freeze-thaw cycles). Same reanalysis
 * caveat as getRecent24hSnowfallIn — this is a model estimate of the
 * recent past, not a direct observation.
 */
export async function getRecentHourlyWindow(
  lat: number,
  lon: number,
  pastDays = 2
): Promise<{ time: string; temperatureF: number; snowfallIn: number }[]> {
  const url =
    `${FORECAST_BASE}?latitude=${lat}&longitude=${lon}` +
    `&hourly=temperature_2m,snowfall&temperature_unit=fahrenheit&precipitation_unit=inch` +
    `&timezone=auto&past_days=${pastDays}&forecast_days=1`;
  const raw = await fetchJson<{
    utc_offset_seconds: number;
    hourly: { time: string[]; temperature_2m: number[]; snowfall: number[] };
  }>(url);

  const now = Date.now();
  return raw.hourly.time
    .map((time, i) => ({ time, temperatureF: raw.hourly.temperature_2m[i], snowfallIn: raw.hourly.snowfall[i] }))
    .filter((h) => localTimeToEpochMs(h.time, raw.utc_offset_seconds) <= now);
}

/**
 * SNOW-01 pragmatic substitute: Open-Meteo's own past-24h hourly snowfall,
 * summed. NOHRSC's snow-analysis grid is the ideal authoritative source
 * for "actual" observed snowfall, but it doesn't expose a simple
 * point-query JSON API — this uses Open-Meteo's `past_days` param instead,
 * which is a model-reanalysis estimate, not a direct observation. Revisit
 * once a real NOHRSC integration is scoped.
 */
export async function getRecent24hSnowfallIn(lat: number, lon: number): Promise<number> {
  const url =
    `${FORECAST_BASE}?latitude=${lat}&longitude=${lon}` +
    `&hourly=snowfall&precipitation_unit=inch&timezone=auto&past_days=1&forecast_days=1`;
  const raw = await fetchJson<{ utc_offset_seconds: number; hourly: { time: string[]; snowfall: number[] } }>(url);
  return sumPastHours(raw.hourly, raw.utc_offset_seconds, 24);
}

/**
 * PERS-06: snowfall since 5pm local yesterday, up to now — "did it dump
 * overnight", for the early-morning wake-up alert. Same model-reanalysis
 * caveat as getRecent24hSnowfallIn. Uses utc_offset_seconds to anchor the
 * local wall-clock times, since the server runs in UTC and parsing them
 * as-is would shift the window by the location's offset. Also returns
 * the location's local date so once-per-morning dedup follows local time.
 */
export async function getOvernightSnowfallIn(
  lat: number,
  lon: number,
  sinceLocalHour = 17
): Promise<{ snowfallIn: number; localDate: string }> {
  const url =
    `${FORECAST_BASE}?latitude=${lat}&longitude=${lon}` +
    `&hourly=snowfall&precipitation_unit=inch&timezone=auto&past_days=1&forecast_days=1`;
  const raw = await fetchJson<{ utc_offset_seconds: number; hourly: { time: string[]; snowfall: number[] } }>(url);

  const offsetMs = raw.utc_offset_seconds * 1000;
  const now = Date.now();
  const localNow = new Date(now + offsetMs); // read with getUTC* = local wall clock
  const localDate = localNow.toISOString().slice(0, 10);
  const windowStartLocal = Date.UTC(
    localNow.getUTCFullYear(),
    localNow.getUTCMonth(),
    localNow.getUTCDate() - (localNow.getUTCHours() >= sinceLocalHour ? 0 : 1),
    sinceLocalHour
  );
  const windowStart = windowStartLocal - offsetMs;

  // Each hourly value is the total for the hour *ending* at its timestamp.
  const snowfallIn = raw.hourly.time.reduce((sum, time, i) => {
    const t = new Date(`${time}Z`).getTime() - offsetMs;
    return t > windowStart && t <= now ? sum + (raw.hourly.snowfall[i] ?? 0) : sum;
  }, 0);

  return { snowfallIn: Math.round(snowfallIn * 10) / 10, localDate };
}

/** SEV-06/07: current + forecast US AQI, PM2.5, PM10. Free, no key, global (US AQI scale used everywhere). */
export async function getAirQuality(lat: number, lon: number): Promise<AirQuality> {
  const url =
    `${AIR_QUALITY_BASE}?latitude=${lat}&longitude=${lon}` +
    `&current=us_aqi,pm2_5,pm10&hourly=us_aqi&forecast_days=3&timezone=auto`;
  const raw = await fetchJson<{
    current: { us_aqi: number | null; pm2_5: number | null; pm10: number | null };
    hourly: { time: string[]; us_aqi: (number | null)[] };
  }>(url);

  return {
    location: { lat, lon },
    currentUsAqi: raw.current.us_aqi,
    currentPm25: raw.current.pm2_5,
    currentPm10: raw.current.pm10,
    forecastUsAqi: raw.hourly.time.map((time, i) => ({ time, usAqi: raw.hourly.us_aqi[i] })),
  };
}

/** SNOW-05: historical daily weather for a lookback window (max ~90 days kept practical here). */
export async function getHistoricalWeather(
  lat: number,
  lon: number,
  startDate: string,
  endDate: string
): Promise<HistoricalDay[]> {
  const url =
    `${ARCHIVE_BASE}?latitude=${lat}&longitude=${lon}` +
    `&start_date=${startDate}&end_date=${endDate}` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum` +
    `&temperature_unit=fahrenheit&precipitation_unit=inch&timezone=auto`;
  const raw = await fetchJson<{
    daily: {
      time: string[];
      temperature_2m_max: number[];
      temperature_2m_min: number[];
      precipitation_sum: number[];
      snowfall_sum: number[];
    };
  }>(url);

  return raw.daily.time.map((date, i) => ({
    date,
    tempMaxF: raw.daily.temperature_2m_max[i],
    tempMinF: raw.daily.temperature_2m_min[i],
    precipitationSumIn: raw.daily.precipitation_sum[i],
    snowfallSumIn: raw.daily.snowfall_sum[i],
  }));
}

// Open-Meteo's multi-location batching (comma-separated latitude/longitude)
// returns an array of per-point response objects — but only when there's
// more than one point. For exactly one point it returns that same object
// *unwrapped*, not a 1-element array (confirmed live: `latitude=41.2`
// alone comes back as `{ latitude: ..., daily: {...} }`, not `[{...}]`).
// Every grid function below hit this the moment a caller passed a single
// point (api/quick-snow, for a user with one saved backcountry pin) —
// normalize here once rather than in each caller.
function asArray<T>(raw: T | T[]): T[] {
  return Array.isArray(raw) ? raw : [raw];
}

/**
 * MAP-04/05: forecast snowfall/precip "map" via a sampled grid of points
 * rather than true raster tiles — Open-Meteo has no gridded-map product,
 * but its forecast endpoint accepts comma-separated multi-location
 * requests in a single call (confirmed live), which makes a coarse point
 * grid cheap. Not NOHRSC-quality resolution, but real forecast data.
 */
export async function getGridDailySnowfallIn(
  points: { lat: number; lon: number }[]
): Promise<{ lat: number; lon: number; valueIn: number }[]> {
  if (points.length === 0) return [];
  const lats = points.map((p) => p.lat).join(",");
  const lons = points.map((p) => p.lon).join(",");
  const url =
    `${FORECAST_BASE}?latitude=${lats}&longitude=${lons}` +
    `&daily=snowfall_sum&precipitation_unit=inch&forecast_days=1&timezone=auto`;

  const raw = asArray(
    await fetchJson<
      | { latitude: number; longitude: number; daily: { snowfall_sum: number[] } }
      | { latitude: number; longitude: number; daily: { snowfall_sum: number[] } }[]
    >(url)
  );
  return raw.map((r, i) => ({ lat: points[i].lat, lon: points[i].lon, valueIn: r.daily.snowfall_sum[0] ?? 0 }));
}

/**
 * Batched multi-location counterpart to getRecent24hSnowfallIn, generalized
 * to any lookback window — same `past_days`/hourly-sum reanalysis
 * substitute, same NOHRSC caveat, just across every resort in one request
 * instead of one location. Confirmed live: Open-Meteo's multi-location
 * batching returns one full { hourly: {...} } object per point, same
 * shape as the single-location endpoint, not a flattened/merged array.
 */
interface GridHourlySnowfall {
  latitude: number;
  longitude: number;
  utc_offset_seconds: number;
  hourly: { time: string[]; snowfall: number[] };
}

export async function getGridRecentSnowfallIn(
  points: { lat: number; lon: number }[],
  hoursBack: number
): Promise<{ lat: number; lon: number; valueIn: number }[]> {
  if (points.length === 0) return [];
  const lats = points.map((p) => p.lat).join(",");
  const lons = points.map((p) => p.lon).join(",");
  const url =
    `${FORECAST_BASE}?latitude=${lats}&longitude=${lons}` +
    `&hourly=snowfall&precipitation_unit=inch&past_days=${Math.ceil(hoursBack / 24)}&forecast_days=1&timezone=auto`;

  const raw = asArray(await fetchJson<GridHourlySnowfall | GridHourlySnowfall[]>(url));
  return raw.map((r, i) => ({ lat: points[i].lat, lon: points[i].lon, valueIn: sumPastHours(r.hourly, r.utc_offset_seconds, hoursBack) }));
}

/**
 * Home page's per-resort snow numbers in ONE request: today's forecast
 * total plus measured-ish (reanalysis) totals for each trailing window in
 * `hoursBack`. Open-Meteo bills a multi-location call per location, so
 * with ~100 resorts the old three separate calls (today / 12h / 7d) per
 * 15 min would have run past the free 10k/day fair-use limit on their own.
 * One call, cached 30 min, is ~5k/day worst case.
 */
export async function getGridSnowSummaryIn(
  points: { lat: number; lon: number }[],
  hoursBack: number[]
): Promise<{ todayIn: number; pastIn: number[] }[]> {
  if (points.length === 0) return [];
  const lats = points.map((p) => p.lat).join(",");
  const lons = points.map((p) => p.lon).join(",");
  const pastDays = Math.ceil(Math.max(...hoursBack) / 24);
  const url =
    `${FORECAST_BASE}?latitude=${lats}&longitude=${lons}` +
    `&hourly=snowfall&daily=snowfall_sum&precipitation_unit=inch&past_days=${pastDays}&forecast_days=1&timezone=auto`;

  type Raw = GridHourlySnowfall & { daily: { time: string[]; snowfall_sum: number[] } };
  const raw = asArray(await fetchJson<Raw | Raw[]>(url, 1800));
  return raw.map((r) => ({
    // With past_days, daily[] starts that many days back — today is the last entry.
    todayIn: r.daily.snowfall_sum.at(-1) ?? 0,
    pastIn: hoursBack.map((h) => sumPastHours(r.hourly, r.utc_offset_seconds, h)),
  }));
}

/**
 * Batched multi-location trailing-N-day snowfall total — past hours only,
 * (now - N×24h, now]. Used to sum whole daily totals, which included the
 * *rest of today's forecast* in a "past 7 days" number.
 */
export async function getGridPastDailySnowfallIn(
  points: { lat: number; lon: number }[],
  days: number
): Promise<{ lat: number; lon: number; valueIn: number }[]> {
  return getGridRecentSnowfallIn(points, days * 24);
}

const COMPARISON_MODELS = ["gfs_seamless", "ecmwf_ifs04", "icon_seamless"] as const;

/** FC-05/06 + SNOW-03 corroboration input: per-model daily snowfall totals. */
export async function getMultiModelDailySnowfall(
  lat: number,
  lon: number
): Promise<Record<(typeof COMPARISON_MODELS)[number], number[]>> {
  const url =
    `${FORECAST_BASE}?latitude=${lat}&longitude=${lon}` +
    `&daily=snowfall_sum&precipitation_unit=inch&timezone=auto&forecast_days=7` +
    `&models=${COMPARISON_MODELS.join(",")}`;

  const raw = await fetchJson<Record<string, unknown>>(url);
  const daily = raw.daily as Record<string, number[]>;

  const result = {} as Record<(typeof COMPARISON_MODELS)[number], number[]>;
  for (const model of COMPARISON_MODELS) {
    result[model] = daily[`snowfall_sum_${model}`] ?? [];
  }
  return result;
}
