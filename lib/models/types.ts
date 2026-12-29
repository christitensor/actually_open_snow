// Coordinate-first location model — see ARCHITECTURE.md "Data flow".
// A resort is just a named, curated coordinate; a backcountry pin is an
// uncurated one. Every data client below takes { lat, lon } and nothing else.

export type LocationSource = "resort" | "pin";

export interface Location {
  lat: number;
  lon: number;
  source: LocationSource;
  /** Set when source === "resort" — key into resorts.json */
  resortId?: string;
  /** Human-readable label, e.g. resort name or "Custom Pin" */
  name: string;
  elevationFt?: number;
  /** Resort base/summit, when known — bounds the elevation-adjuster slider (ElevationAdjuster.tsx). Pins fall back to elevationFt +/- a fixed range. */
  minElevationFt?: number;
  maxElevationFt?: number;
}

export interface Resort {
  id: string;
  name: string;
  /** Display grouping, e.g. "Northern Utah", "Colorado", "Tahoe & Sierra" (see data/resorts.json). */
  region: string;
  /** Two-letter US state code — drives the home page's state dropdown. */
  state: string;
  lat: number;
  lon: number;
  baseElevationFt: number;
  midElevationFt?: number;
  summitElevationFt: number;
}

export interface HourlyForecastPoint {
  time: string; // ISO 8601
  temperatureF: number;
  relativeHumidityPct: number;
  precipitationIn: number;
  snowfallIn: number;
  windSpeedMph: number;
  windGustMph: number;
  windDirectionDeg: number;
  weatherCode: number;
  freezingLevelFt: number;
  /** Total cloud cover, 0-100. null when the model doesn't provide it. */
  cloudCoverPct: number | null;
  /** Chance of ≥0.1 mm precip this hour, 0-100 (ensemble-based; runs out before the 16-day range ends). */
  precipProbabilityPct: number | null;
  /** Visibility in miles (Open-Meteo reports meters). null when unavailable. */
  visibilityMi: number | null;
}

export interface DailyForecastDay {
  date: string; // YYYY-MM-DD
  tempMaxF: number;
  tempMinF: number;
  precipitationSumIn: number;
  snowfallSumIn: number;
  windSpeedMaxMph: number;
  windGustMaxMph: number;
  windDirectionDominantDeg: number;
  weatherCode: number;
  /** Local wall-clock ISO datetime (no offset), same convention as HourlyForecastPoint.time */
  sunrise: string;
  sunset: string;
  /** Mean cloud cover over the day, 0-100 */
  cloudCoverMeanPct: number | null;
  /** Highest hourly precip chance in the day, 0-100 */
  precipProbabilityMaxPct: number | null;
  /** Hours of direct sun (Open-Meteo sunshine_duration) */
  sunshineHours: number | null;
}

/** One day of the elevation-adjusted forecast (FC-10-adj), produced by lib/derive/elevation-snow.ts. Not the full ForecastResponse: no hourly block, no wind. */
export interface ElevationAdjustedDay {
  date: string;
  tempMaxF: number;
  tempMinF: number;
  precipitationSumIn: number;
  snowfallSumIn: number;
  /** Which forecast the day's precip/snow came from: NWS gridpoint (days ~1-7), Open-Meteo (beyond NWS range / outside the US), or both (the day NWS coverage ends). */
  precipSource: "nws" | "open-meteo" | "mixed";
}

/** One NWS gridpoint QPF period (usually 6h), with the matching snow/temp/snow-level forecasts averaged over it. All values are for the NWS grid cell's own elevation. */
export interface NwsPrecipPeriod {
  /** UTC epoch ms */
  startMs: number;
  hours: number;
  qpfIn: number;
  /** null when NWS has no snowfallAmount for this period (its snow grid usually ends one period before QPF). */
  snowIn: number | null;
  tempF: number | null;
  snowLevelFt: number | null;
}

export interface NwsPrecipForecast {
  /** Elevation of the NWS 2.5km grid cell the forecast is valid for — not the resort's base. */
  gridElevationFt: number;
  periods: NwsPrecipPeriod[];
}

/** FC-10-adj: how much more liquid precip falls per 1,000 ft of elevation gain, calibrated against nearby SNOTEL gauges. */
export interface PrecipGradient {
  /** Fraction, e.g. 0.08 = +8% per 1,000 ft. What the model actually uses. */
  perKft: number;
  source: "snotel" | "default";
  /** Raw regression result before blending with the default, when a fit was possible. */
  fitPerKft: number | null;
  /** Weighted r² of the fit — how much of the station-to-station difference elevation explains. */
  r2: number | null;
  stationCount: number;
}

/** Everything the elevation slider needs, fetched once per page so the slider can recompute in the browser with no extra requests. */
export interface ElevationModelInputs {
  utcOffsetSeconds: number;
  openMeteo: {
    /** Elevation Open-Meteo downscaled its point forecast to (its own DEM at the lat/lon). */
    refElevationFt: number;
    hourly: { time: string; temperatureF: number; precipitationIn: number; freezingLevelFt: number }[];
  };
  nws: NwsPrecipForecast | null;
  gradient: PrecipGradient;
}

export interface ForecastResponse {
  location: { lat: number; lon: number };
  generatedAt: string;
  hourly: HourlyForecastPoint[];
  daily: DailyForecastDay[];
  source: "open-meteo";
  /** Elevation (ft) Open-Meteo downscaled this point forecast to — its own terrain model at the lat/lon, which can differ from a resort's listed base. */
  modelElevationFt: number;
  /** Seconds east of UTC for this location (e.g. -21600 for MDT) — lets callers build a correct absolute timestamp from a local wall-clock string, since `hourly`/`daily` times carry no offset of their own (Open-Meteo's `timezone=auto`). */
  utcOffsetSeconds: number;
}

export interface SnowLevelPoint {
  time: string;
  snowLevelFt: number | null; // NWS gridpoint snowLevel, converted to feet
  freezingLevelFt: number | null; // Open-Meteo freezing_level_height, converted to feet
}

export interface SnowLevelResponse {
  location: { lat: number; lon: number };
  points: SnowLevelPoint[];
  /** Only present when the point falls inside an NWS forecast zone (US only) */
  nwsAvailable: boolean;
}

/** FC-10 per-day rollup for the daily forecast table — afternoon snow line for each forecast date. */
export interface DailySnowLine {
  date: string;
  snowLineFt: number | null;
  source: "nws" | "estimated";
}

export interface ElevationResponse {
  lat: number;
  lon: number;
  elevationFt: number;
  source: "open-meteo-elevation";
}

export interface NwsAlert {
  id: string;
  event: string;
  headline: string;
  severity: string;
  urgency: string;
  areaDesc: string;
  effective: string;
  expires: string;
}

export interface AvalancheZone {
  zoneId: string;
  /** Short center code, e.g. "UAC", "CAIC" — required by avalanche.org's forecast query. */
  centerId: string;
  centerName: string;
  zoneName: string;
  /** The center's own forecast page for this zone. */
  link: string | null;
  /** Today's highest rating from the map layer, 1-5; null when the center posts "no rating" (-1/0). */
  overallDanger: number | null;
  offSeason: boolean;
  travelAdvice: string | null;
  /** IANA timezone of the center, e.g. "America/Denver" */
  timezone: string | null;
  /** The map layer's `warning.product` when a warning is in effect, else null. */
  warning: unknown;
}

export interface AvalancheProblem {
  name: string;
  likelihood: string | null;
  /** D-scale size range, e.g. ["1.0", "1.5"] */
  size: string[];
  /** e.g. "northwest upper" — aspect + elevation band (upper/middle/lower) */
  locations: string[];
  /** Forecaster's discussion of this problem (UAC; avalanche.org centers when they write one). */
  description?: string;
  /** The center's generic explanation of this problem type ("Wet Loose avalanches are..."). */
  about?: string;
}

/** A field photo or video a center attached to its forecast. */
export interface AvalancheMedia {
  type: "image" | "video";
  thumbnailUrl: string;
  /** Where tapping it goes: the full-size image, or the video on YouTube. */
  href: string;
  caption: string;
}

export interface AvalancheForecast {
  zoneId: string;
  /** The forecast's own name for this zone, when it has one (CAIC's map-layer names are just "CAIC zone"). */
  zoneName: string | null;
  dangerAboveTreeline: number | null;
  dangerNearTreeline: number | null;
  dangerBelowTreeline: number | null;
  /** Highest current rating: from the elevation bands when the center publishes them, else the map layer's overall rating. */
  overallDanger: number | null;
  /** False when the center only publishes an overall rating to avalanche.org (e.g. UAC) — the elevation breakdown lives on its own site. */
  hasBandRatings: boolean;
  tomorrow: { above: number | null; near: number | null; below: number | null } | null;
  problems: AvalancheProblem[];
  summary: string;
  issuedAt: string;
  expiresAt: string;
  url: string;
  /** Per-aspect danger, 24 values: above treeline N,NE,E,SE,S,SW,W,NW, then near, then below. 1-5 or null. Only when the center publishes it (UAC). */
  rose: (number | null)[] | null;
  /** Avalanche Warning / special bulletin text, if one is in effect. */
  warning: string | null;
  /** Extra forecaster sections (recent activity, weather, ...). */
  discussion: { heading: string; text: string }[];
  author: string | null;
  /**
   * "forecast" = daily danger ratings; "summary" = a center's general
   * conditions update (early/late season, before or after daily ratings).
   */
  productType: "forecast" | "summary" | null;
  /** Field photos/videos from the forecast, newest first as the center ordered them. */
  media: AvalancheMedia[];
  /** The forecast's own date (YYYY-MM-DD, center-local), when known. */
  forecastDate: string | null;
  /** True when the latest available forecast has expired (UAC: is older than yesterday). */
  isStale: boolean;
  source: "avalanche.org" | "uac";
}

/** BC-03: a single field report from utahavalanchecenter.org's public observations feed — either an avalanche occurrence or a general (no-avalanche) field observation. */
export interface AvalancheObservation {
  id: string;
  type: "avalanche" | "observation";
  title: string;
  date: string;
  region: string;
  locationName: string;
  observerName: string | null;
  aspect: string | null;
  elevationFt: number | null;
  slopeAngle: string | null;
  redFlags: string | null;
  details: string;
  lat: number | null;
  lon: number | null;
  detailsUrl: string;
}

export interface SnotelStation {
  stationTriplet: string;
  name: string;
  lat: number;
  lon: number;
  elevationFt: number;
  distanceMi: number;
}

export interface SnotelReading {
  station: SnotelStation;
  date: string;
  snowDepthIn: number | null;
  sweIn: number | null;
}

export interface AfdProduct {
  wfo: string;
  issuedAt: string;
  text: string;
}

export interface ConditionsSummary {
  location: { lat: number; lon: number };
  generatedAt: string;
  narrative: string;
  corroboration: {
    modelsAgree: boolean;
    modelSpreadIn: number | null;
    afdMentionsUncertainty: boolean;
    recentSnotelMatchesForecast: boolean | null;
  };
}

export interface AirQuality {
  location: { lat: number; lon: number };
  currentUsAqi: number | null;
  currentPm25: number | null;
  currentPm10: number | null;
  forecastUsAqi: { time: string; usAqi: number | null }[];
}

export interface HistoricalDay {
  date: string;
  tempMaxF: number;
  tempMinF: number;
  precipitationSumIn: number;
  snowfallSumIn: number;
}

/** A curated key station (data/key-stations.ts) with its latest live reading merged in. */
export interface KeyStationReading {
  name: string;
  elevationFt: number;
  tempF: number | null;
  windSpeedMph: number | null;
  windDirectionDeg: number | null;
  timestamp: string | null;
}

/** PERS-03: an email-based snow alert subscription. No accounts/login — subscribe by email + location, like a mailing list. */
export interface AlertSubscription {
  id: number;
  email: string;
  locationName: string;
  lat: number;
  lon: number;
  thresholdIn: number;
  unsubscribeToken: string;
  createdAt: string;
  lastNotifiedDate: string | null;
}

/** PERS-01 favorite: a Location plus when it was saved. Shared shape between
 * the localStorage store (signed-out) and the server-side favorites table
 * (signed-in) so the same data moves between them without translation. */
export type FavoriteLocation = Location & { savedAt: string };

export interface Webcam {
  id: string;
  name: string;
  resortId?: string;
  lat: number;
  lon: number;
  /** Direct hotlinkable still-image URL, when verified — see data/webcams.ts for how each was found. */
  imageUrl?: string;
  /** Query param name used to cache-bust imageUrl, when the CDN 404s on any param it doesn't recognize (e.g. skiutah.com's blob endpoint only accepts "_ts") rather than just ignoring unknown ones. Defaults to "t". */
  cacheBustParam?: string;
  /** Embeddable live-video URL (YouTube livestream `embed/{id}`, etc.), when a resort publishes its cams that way instead of a still image. At most one of imageUrl/videoEmbedUrl is set per entry. */
  videoEmbedUrl?: string;
  pageUrl: string;
  source: "resort" | "udot" | "idaho-511";
}
