"use client";

import { Fragment, useMemo, useState } from "react";
import type { DailyForecastDay, DailySnowLine, ElevationModelInputs, HourlyForecastPoint } from "@/lib/models/types";
import { splitDayNightAdjusted, splitDayNightSnow, type DayNightSplit } from "@/lib/derive/day-night";
import { estimateDailyPowderQuality, type PowderQualityEstimate } from "@/lib/derive/powder-quality";
import { ElevationSlider, useElevation } from "@/components/location/ElevationContext";
import { degToCompass } from "@/lib/util/wind";
import { describeWeather } from "@/lib/util/weather-code";
import Section from "@/components/ui/Section";

// FC-10 + FC-10-adj: the 14-day forecast table, with an elevation slider
// that recalculates High/Low, New snow, and Precip for the whole forecast.
// The elevation is shared page-wide (ElevationContext), so the Snow
// Summary and today's-snow tile move with it.
//
// Those three columns come from lib/derive/elevation-snow.ts at every
// slider position, including the base: NWS gridpoint precip/snow for days
// ~1-7 (Open-Meteo after), adjusted for elevation with a SNOTEL-calibrated
// precip gradient and a temperature-dependent snow ratio. The model's
// inputs ship with the page, so the slider recomputes instantly in the
// browser — no request per drag (the old version refetched Open-Meteo on
// every move and still came out nearly flat above the snow line).
//
// Snow line and Wind describe the storm as a whole, not a spot
// elevation, so they don't change with the slider.
//
// FC-13 (issue #28) + FC-07 per-day (issue #26): tapping a day expands a
// detail row with the overnight (12am-8am) / daytime (8am-5pm) / evening
// (5pm-12am) split of that day's snow, plus the day's powder-quality
// estimate under its New snow figure. The split distributes the day's
// displayed (elevation-adjusted) total by the hourly model's
// precipitation timing, so the parts sum to the headline number — see
// lib/derive/day-night.ts for why timing and amount come from different
// signals (the v1 split read raw hourly snowfall and showed ~1" against
// a 16" modeled day whenever the grid point sat below the snow line).
// v3: when Open-Meteo's hourly has no signal for a day (its amounts can
// be all zero on NWS-sourced days), the split falls back to the
// elevation model's own adjusted hourly series at the selected
// elevation, which spreads the NWS periods across their hours.

const FORECAST_DISPLAY_DAYS = 14;

function fmtDate(iso: string) {
  return new Date(iso + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

const pct = (x: number) => `${(x * 100).toFixed(x * 100 >= 10 ? 0 : 1)}%`;

export default function ForecastTable({
  dailyForecast,
  dailySnowLines,
  elevationModel,
  hourly,
}: {
  dailyForecast: DailyForecastDay[];
  dailySnowLines: DailySnowLine[];
  elevationModel: ElevationModelInputs | null;
  hourly: HourlyForecastPoint[];
}) {
  const { selected, isAdjusted, modeledByDate, modeledByHour } = useElevation();
  const days = dailyForecast.slice(0, FORECAST_DISPLAY_DAYS);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  // FC-13 v3 fallback timing series: the model's adjusted hours at the
  // selected elevation, as a flat list for splitDayNightAdjusted.
  const adjustedHours = useMemo(() => (modeledByHour ? [...modeledByHour.values()] : null), [modeledByHour]);
  const qualities = new Map(
    days.map((d) => [d.date, estimateDailyPowderQuality(hourly.filter((h) => h.time.startsWith(d.date)))])
  );
  const nwsDays = modeledByDate ? days.filter((d) => modeledByDate.get(d.date)?.precipSource !== "open-meteo").length : 0;
  const gradient = elevationModel?.gradient;
  const highlight = modeledByDate != null && isAdjusted;
  const weekSnow = days.slice(0, 7).reduce((s, d) => s + (modeledByDate?.get(d.date)?.snowfallSumIn ?? d.snowfallSumIn), 0);
  const nextSnowDay = days.find((d) => (modeledByDate?.get(d.date)?.snowfallSumIn ?? d.snowfallSumIn) >= 1);

  return (
    <Section
      id="daily-forecast"
      title={`${FORECAST_DISPLAY_DAYS}-day forecast`}
      meta={highlight ? <span className="pill bg-primary/10 text-primary">At {selected.toLocaleString()} ft</span> : undefined}
      summary={`${weekSnow.toFixed(1)}" over the next 7 days${nextSnowDay ? ` · next 1"+ day: ${nextSnowDay === days[0] ? "today" : fmtDate(nextSnowDay.date)}` : ""}`}
    >
      <p className="mb-3 text-xs text-muted-foreground">
        Days 8+ are lower-confidence trend guidance from Open-Meteo&apos;s model blend, not a precise day-by-day call —
        treat them as a heads-up on pattern changes, not a packing list. Tap any day for its overnight / daytime /
        evening snow split and snow quality.
      </p>

      <ElevationSlider />

      <div className="overflow-x-auto">
        <table className="w-full min-w-[780px] text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="sticky left-0 z-10 border-r border-border bg-card py-1 pr-4 font-medium">Day</th>
              <th className="py-1 pr-4 pl-4 font-medium">Sky</th>
              <th className="py-1 pr-4 font-medium">High / Low</th>
              <th className="py-1 pr-4 font-medium">New snow</th>
              <th className="py-1 pr-4 font-medium">Precip (liquid)</th>
              <th className="py-1 pr-4 font-medium">Snow line</th>
              <th className="py-1 font-medium">Wind</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d, i) => {
              const snowLine = dailySnowLines[i];
              const modeled = modeledByDate?.get(d.date);
              const row = modeled ?? d;
              const adjusted = highlight && modeled != null;
              const quality = qualities.get(d.date) ?? null;
              const split =
                splitDayNightSnow(hourly, d.date, row.snowfallSumIn) ??
                (adjustedHours ? splitDayNightAdjusted(adjustedHours, d.date, row.snowfallSumIn) : null);
              const expanded = expandedDate === d.date;
              return (
                <Fragment key={d.date}>
                  <tr
                    className={`cursor-pointer border-t border-border hover:bg-muted/40 ${i >= 7 ? "text-muted-foreground" : ""} ${expanded ? "bg-muted/40" : ""}`}
                    onClick={() => setExpandedDate(expanded ? null : d.date)}
                    aria-expanded={expanded}
                    title="Tap for the day's snow split"
                  >
                    <td className="sticky left-0 z-10 border-r border-border bg-card py-1.5 pr-4 font-medium">
                      {fmtDate(d.date)}{" "}
                      <span className="text-[10px] text-muted-foreground" aria-hidden="true">
                        {expanded ? "▾" : "▸"}
                      </span>
                    </td>
                    <td className="py-1.5 pr-4 pl-4">
                      <SkyCell day={d} />
                    </td>
                    <td className={`py-1.5 pr-4 ${adjusted ? "font-semibold text-primary" : ""}`}>
                      {Math.round(row.tempMaxF)}° / {Math.round(row.tempMinF)}°
                    </td>
                    <td className={`py-1.5 pr-4 ${adjusted ? "font-semibold text-primary" : ""}`}>
                      {row.snowfallSumIn > 0 ? `${row.snowfallSumIn.toFixed(1)}"` : "—"}
                      {quality && row.snowfallSumIn > 0 && (
                        <div className="text-[11px] font-normal text-muted-foreground">{quality.quality}</div>
                      )}
                    </td>
                    <td className={`py-1.5 pr-4 ${adjusted ? "font-semibold text-primary" : ""}`}>{row.precipitationSumIn.toFixed(2)}&quot;</td>
                    <td className="py-1.5 pr-4">{snowLine?.snowLineFt != null ? `${snowLine.snowLineFt.toLocaleString()} ft` : "—"}</td>
                    <td className="py-1.5">
                      {Math.round(d.windSpeedMaxMph)}
                      {d.windGustMaxMph > d.windSpeedMaxMph + 3 ? ` G${Math.round(d.windGustMaxMph)}` : ""} mph {degToCompass(d.windDirectionDominantDeg)}
                    </td>
                  </tr>
                  {expanded && (
                    <tr className="border-t border-border/50 bg-muted/30">
                      <td colSpan={7} className="py-3 pr-4 pl-4">
                        <DayDetail split={split} quality={quality} dayTotalIn={row.snowfallSumIn} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2 space-y-1 text-xs text-muted-foreground">
        <p>
          {modeledByDate ? (
            <>
              New snow and Precip use the{" "}
              {nwsDays > 0 ? `NWS (NOAA) gridpoint forecast for the first ${nwsDays} days and Open-Meteo after` : "Open-Meteo forecast (no NWS coverage here)"}, adjusted to the
              elevation above: precip grows <strong>{gradient ? pct(gradient.perKft) : "—"} per 1,000 ft</strong>
              {gradient?.source === "snotel"
                ? ` (fitted to ${gradient.stationCount} nearby SNOTEL gauges' 10-year water-year totals${gradient.r2 != null && gradient.r2 < 0.5 ? ", blended with a 7% default since elevation explains only part of the station-to-station difference" : ""})`
                : " (default; not enough nearby SNOTEL gauges to calibrate)"}
              , and snow gets fluffier as it gets colder (≈8:1 near freezing up to 18:1 in cold storms) instead of a flat ratio.
              {elevationModel?.nws ? ` At the NWS grid cell's own elevation (${elevationModel.nws.gridElevationFt.toLocaleString()} ft) it matches NWS's snowfall forecast.` : ""}
            </>
          ) : (
            "Elevation model unavailable right now — showing Open-Meteo's daily forecast for the base elevation, and the slider is disabled."
          )}
        </p>
        <p>
          Snow line is an afternoon estimate —{" "}
          {dailySnowLines.some((d) => d.source === "nws") ? "NWS gridpoint forecast where available, Open-Meteo freezing level beyond its ~7-day range." : "Open-Meteo freezing level (no NWS coverage for this point)."}{" "}
          Precip (liquid) is rain + snow water content, so it won&apos;t match New snow on warm days. Snow line and Wind describe the storm as a whole and
          don&apos;t change with the slider.
        </p>
        <p>
          In a day&apos;s detail: overnight is 12am–8am, daytime is 8am–5pm (what falls while lifts spin) and evening is 5pm–12am; the split follows the
          hourly model&apos;s precipitation timing and sums to the day&apos;s New snow total. Evening snow is on the ground the next morning, so for
          first-chair freshness add yesterday&apos;s evening to today&apos;s overnight. Snow quality under a day&apos;s New snow is FC-07&apos;s
          temperature-based estimate for that day.
        </p>
      </div>
    </Section>
  );
}

// FC-13: the expanded day detail — overnight / daytime / evening split
// with a proportional bar, plus the day's powder-quality estimate. The
// parts sum to the day's displayed total (see lib/derive/day-night.ts).
function DayDetail({
  split,
  quality,
  dayTotalIn,
}: {
  split: DayNightSplit | null;
  quality: PowderQualityEstimate | null;
  dayTotalIn: number;
}) {
  if (!split) {
    return (
      <p className="text-xs text-muted-foreground">
        {dayTotalIn > 0.05
          ? "The hourly model has no precipitation timing for this day, so there's no overnight / daytime / evening split to show."
          : "No new snow forecast for this day, so there's no split to show."}
      </p>
    );
  }
  const total = split.overnightIn + split.daytimeIn + split.eveningIn;
  const nightPct = total > 0 ? Math.round((split.overnightIn / total) * 100) : 0;
  const dayPct = total > 0 ? Math.round((split.daytimeIn / total) * 100) : 0;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm">
        <span>
          🌙 <strong>Overnight</strong> <span className="text-muted-foreground">(12am–8am)</span>:{" "}
          <strong>{split.overnightIn.toFixed(1)}&quot;</strong>
        </span>
        <span>
          ☀️ <strong>Daytime</strong> <span className="text-muted-foreground">(8am–5pm)</span>:{" "}
          <strong>{split.daytimeIn.toFixed(1)}&quot;</strong>
        </span>
        <span>
          🌇 <strong>Evening</strong> <span className="text-muted-foreground">(5pm–12am)</span>:{" "}
          <strong>{split.eveningIn.toFixed(1)}&quot;</strong>
        </span>
        {quality && (
          <span className="pill bg-primary/10 text-primary">
            Snow quality: {quality.quality} · ~{quality.estimatedRatio}:1 est.
          </span>
        )}
      </div>
      <div className="flex h-2 w-full max-w-md overflow-hidden rounded-full" aria-hidden="true">
        <div className="bg-blue-800 dark:bg-blue-600" style={{ width: `${nightPct}%` }} />
        <div className="bg-amber-400" style={{ width: `${dayPct}%` }} />
        <div className="bg-indigo-400" style={{ width: `${100 - nightPct - dayPct}%` }} />
      </div>
      <p className="text-[11px] text-muted-foreground">
        Split by when the day&apos;s precipitation falls in the hourly model, applied to the day&apos;s
        elevation-adjusted total — the parts sum to the New snow figure above. Evening snow is on the ground the
        next morning: for first chair, add yesterday&apos;s evening to today&apos;s overnight.
      </p>
    </div>
  );
}

// Icon + one-word sky, then the two numbers that answer "will it be nice
// out": highest precip chance and hours of direct sun.
function SkyCell({ day }: { day: DailyForecastDay }) {
  const w = describeWeather(day.weatherCode);
  const sun = day.sunshineHours;
  const chance = day.precipProbabilityMaxPct;
  return (
    <div className="flex items-center gap-2" title={day.cloudCoverMeanPct != null ? `${w.label} · ${day.cloudCoverMeanPct}% avg cloud cover` : w.label}>
      <span className="text-xl leading-none" role="img" aria-label={w.label}>
        {w.icon}
      </span>
      <div className="leading-tight">
        <div className="hidden whitespace-nowrap text-xs font-medium text-foreground sm:block">{w.label}</div>
        <div className="whitespace-nowrap text-[11px] text-muted-foreground tabular-nums">
          {chance != null && <span className={chance >= 60 ? "font-semibold text-primary" : ""}>☔{chance}%</span>}
          {chance != null && sun != null && " · "}
          {sun != null && <span>☀{Math.round(sun)}h</span>}
        </div>
      </div>
    </div>
  );
}
