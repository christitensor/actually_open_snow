// FC-13 (issue #28): split a forecast day's snowfall into when it falls —
// overnight (12am-8am), daytime (8am-5pm) and evening (5pm-12am) — so a
// tapped day in the forecast table accounts for the same total the row
// headlines.
//
// v2 (Nov 2026): the first version bucketed the RAW hourly snowfall into
// 5pm-5pm ski-day windows and deliberately didn't rescale to the
// elevation-adjusted daily total. That fell apart exactly on the days
// that matter: when the Open-Meteo grid point sits below the snow line,
// its hourly snowfall is ~0 (the precip falls as rain at grid elevation)
// while the elevation model puts double-digit snow on the resort —
// Snowbasin, Dec 6 2026: headline 16.1", the split showed 0.2" + 0.8".
// Timing and amount have to come from different signals:
//
// - TIMING from the hourly precipitation (liquid) pattern within the
//   calendar day. Precip timing barely changes with elevation even when
//   the phase does, so the storm's shape survives the grid-point rain
//   problem. Falls back to hourly snowfall timing when a day has no
//   precip signal (e.g. a total the model built from NWS grid precip).
// - AMOUNT from the day's displayed total (the elevation-modeled figure
//   at the selected elevation), distributed by those shares, so the
//   three parts sum to the headline number.
//
// v3 (Nov 2026): one more source mismatch. On NWS-sourced days the
// displayed total comes from NWS gridpoint QPF (through the elevation
// model), but Open-Meteo's hourly can carry no precip signal at all
// for the day — probability only, amounts zero for all 24 hours — so
// both share fallbacks came up empty and the split vanished (Snowbasin,
// Dec 5 2026: 3.0" headline, "no precipitation timing").
// splitDayNightAdjusted covers those days: it buckets the elevation
// model's own adjusted hourly series at the selected elevation —
// which already spreads each NWS period across its hours — and
// distributes the same displayed total by those shares.
//
// Buckets are calendar-day (12am-8am / 8am-5pm / 5pm-12am) rather than
// the original 5pm-5pm ski day: it's the only windowing under which the
// parts can sum to the calendar-day total the table shows. Read across
// two rows for first chair: yesterday's evening + today's overnight is
// what's fresh in the morning.

import type { HourlyForecastPoint } from "@/lib/models/types";
import type { ElevationAdjustedHour } from "@/lib/derive/elevation-snow";

export interface DayNightSplit {
  overnightIn: number;
  daytimeIn: number;
  eveningIn: number;
}

export const DAY_START_HOUR = 8; // 8am
export const DAY_END_HOUR = 17; // 5pm

const round1 = (x: number) => Math.round(x * 10) / 10;

interface TimingSample {
  time: string;
  precip: number;
  snow: number;
}

/**
 * Sum one calendar day's hours into the three windows' precip and snow
 * totals. Both timing series (Open-Meteo hourly points and the
 * elevation model's adjusted hours) key on the same Open-Meteo local
 * hour strings, so one bucketer serves both.
 */
function bucketDay(
  samples: TimingSample[],
  date: string
): [number, number, number, number, number, number] {
  let nightPrecip = 0,
    dayPrecip = 0,
    evePrecip = 0;
  let nightSnow = 0,
    daySnow = 0,
    eveSnow = 0;
  for (const h of samples) {
    if (!h.time.startsWith(date)) continue;
    const hour = Number(h.time.slice(11, 13));
    if (hour < DAY_START_HOUR) {
      nightPrecip += h.precip;
      nightSnow += h.snow;
    } else if (hour < DAY_END_HOUR) {
      dayPrecip += h.precip;
      daySnow += h.snow;
    } else {
      evePrecip += h.precip;
      eveSnow += h.snow;
    }
  }
  return [nightPrecip, dayPrecip, evePrecip, nightSnow, daySnow, eveSnow];
}

/**
 * Distribute `totalIn` (the day's displayed snowfall total) across the
 * day's three windows by a bucketed timing signal: precipitation shares
 * first, snowfall shares when the day has no precip signal. Returns
 * null when the day has no snow or no timing signal at all.
 */
function distributeByTiming(
  totalIn: number,
  sums: [number, number, number, number, number, number]
): DayNightSplit | null {
  if (totalIn <= 0.05) return null;
  const [nightPrecip, dayPrecip, evePrecip, nightSnow, daySnow, eveSnow] = sums;
  const precipSum = nightPrecip + dayPrecip + evePrecip;
  const snowSum = nightSnow + daySnow + eveSnow;
  let shares: [number, number, number] | null = null;
  if (precipSum > 0.001) {
    shares = [nightPrecip / precipSum, dayPrecip / precipSum, evePrecip / precipSum];
  } else if (snowSum > 0.01) {
    shares = [nightSnow / snowSum, daySnow / snowSum, eveSnow / snowSum];
  }
  if (!shares) return null;

  const parts = shares.map((s) => round1(s * totalIn));
  // Absorb rounding residue into the largest bucket so the parts sum to
  // the (rounded) headline total exactly.
  const target = round1(totalIn);
  const residue = round1(target - (parts[0] + parts[1] + parts[2]));
  if (residue !== 0) {
    const largest = parts.indexOf(Math.max(...parts));
    parts[largest] = round1(parts[largest] + residue);
  }
  return { overnightIn: parts[0], daytimeIn: parts[1], eveningIn: parts[2] };
}

/**
 * The split from Open-Meteo's hourly timing — the primary path, used
 * whenever that series carries a signal for the day.
 */
export function splitDayNightSnow(
  hourly: HourlyForecastPoint[],
  date: string,
  totalIn: number
): DayNightSplit | null {
  return distributeByTiming(
    totalIn,
    bucketDay(
      hourly.map((h) => ({ time: h.time, precip: h.precipitationIn, snow: h.snowfallIn })),
      date
    )
  );
}

/**
 * v3 fallback: the split from the elevation model's adjusted hourly
 * series at the selected elevation. That series already spreads each
 * NWS period's QPF across its hours, so NWS-sourced days keep a real
 * timing signal even when Open-Meteo's hourly is all zeros.
 */
export function splitDayNightAdjusted(
  adjusted: ElevationAdjustedHour[],
  date: string,
  totalIn: number
): DayNightSplit | null {
  return distributeByTiming(
    totalIn,
    bucketDay(
      adjusted.map((h) => ({ time: h.time, precip: h.precipIn, snow: h.snowIn })),
      date
    )
  );
}
