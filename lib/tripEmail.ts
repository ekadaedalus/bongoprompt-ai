// The trip confirmation email, sent after a trip is saved. Server-only.
import type { TripRecord } from "./types";
import { plural, shortDate, taka } from "./format";
import { sendEmail } from "./email";

const BOOK_SITE = { Train: "Bangladesh Railway", Bus: "Shohoz", Flight: "the airline" } as const;

/** Trip data comes from the browser, so everything is escaped before it goes into the HTML. */
function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Only http(s) links are put in the email. */
function safeUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

interface Row {
  label: string;
  value: string;
}

interface Link {
  label: string;
  url: string;
}

/** Everything the email shows, as plain strings. The HTML and text versions are both built from this. */
function tripFacts(trip: TripRecord) {
  const r = trip.request;
  const t = trip.transport;
  const fare = t.fares?.find((f) => f.cls === t.fare_class);

  const transportRows: Row[] = [
    { label: "Type", value: t.type + (t.train_number ? ` (train ${t.train_number})` : "") },
    { label: "Provider", value: t.provider },
    { label: "Departs", value: [t.departure_station, t.departure_time].filter(Boolean).join(", ") },
    { label: "Arrives", value: [t.arrival_station, t.arrival_time].filter(Boolean).join(", ") },
  ];
  if (t.duration) transportRows.push({ label: "Duration", value: t.duration });
  if (t.type === "Train" && (fare || t.fare_class)) {
    transportRows.push({ label: "Fare class", value: fare?.label ?? String(t.fare_class) });
  }

  const hotelRows: Row[] = [{ label: "Name", value: trip.hotel.name }];
  const address = trip.hotel.fullAddress || trip.hotel.location;
  if (address) hotelRows.push({ label: "Address", value: address });
  if (trip.hotel.roomName) {
    hotelRows.push({
      label: "Room",
      value: trip.hotel.roomName + (trip.hotel.rooms > 1 ? ` × ${trip.hotel.rooms}` : ""),
    });
  }

  const costRows: Row[] = [
    { label: `Transport (${t.type})`, value: taka(trip.costs.transport) },
    { label: "Hotel", value: taka(trip.costs.hotel) },
  ];
  if (trip.guide) costRows.push({ label: "Guide", value: taka(trip.costs.guide) });

  const links: Link[] = [];
  const transportUrl = safeUrl(t.booking_url);
  if (transportUrl) {
    links.push({ label: `Book your ${t.type.toLowerCase()} on ${t.type === "Flight" ? t.provider : BOOK_SITE[t.type]}`, url: transportUrl });
  }
  const hotelUrl = safeUrl(trip.hotel.bookingUrl);
  if (hotelUrl) links.push({ label: `Book ${trip.hotel.name} on Agoda`, url: hotelUrl });

  return {
    route: `${r.origin ?? "Your city"} → ${r.destination ?? ""}`,
    dates: `${shortDate(r.checkinDate)} – ${shortDate(r.checkoutDate)}`,
    tripRows: [
      { label: "Check-in", value: shortDate(r.checkinDate) },
      { label: "Check-out", value: shortDate(r.checkoutDate) },
      { label: "Nights", value: String(r.nights) },
      { label: "Travellers", value: String(r.travellers) },
    ] as Row[],
    transportRows,
    hotelRows,
    guide: trip.guide
      ? {
          line: `${trip.guide.name} · ${plural(trip.guideHours, "hour")}`,
          note:
            trip.guide.kind === "registered" && trip.guide.phone
              ? `Call ${trip.guide.name} on ${trip.guide.phone} to confirm the date and time.`
              : trip.guide.kind === "sample"
                ? "Guide booking is launching soon. Nothing has been booked."
                : "",
        }
      : null,
    costRows,
    total: taka(trip.costs.total),
    itinerary: trip.itinerary ?? [],
    links,
  };
}

function buildText(trip: TripRecord, f: ReturnType<typeof tripFacts>): string {
  const rows = (list: Row[]) => list.map((row) => `  ${row.label}: ${row.value}`).join("\n");
  const out = [
    "Your BongoPrompt trip is saved",
    "",
    `Trip ID: ${trip.id}`,
    f.route,
    rows(f.tripRows),
    "",
    "TRANSPORT",
    rows(f.transportRows),
    "",
    "HOTEL",
    rows(f.hotelRows),
  ];
  if (f.guide) {
    out.push("", "LOCAL GUIDE", `  ${f.guide.line}`);
    if (f.guide.note) out.push(`  ${f.guide.note}`);
  }
  out.push("", "COST", rows(f.costRows), `  Total: ${f.total}`);
  if (f.itinerary.length) {
    out.push("", "DAY-BY-DAY PLAN");
    for (const d of f.itinerary) {
      out.push(`  Day ${d.day}`);
      if (d.morning) out.push(`    Morning: ${d.morning}`);
      if (d.afternoon) out.push(`    Afternoon: ${d.afternoon}`);
      if (d.evening) out.push(`    Evening: ${d.evening}`);
      if (d.food) out.push(`    Try: ${d.food}`);
    }
  }
  out.push("", "Prices are estimates from the time you planned and may change. Nothing has been booked yet.");
  if (f.links.length) {
    out.push("", "BOOK");
    for (const l of f.links) out.push(`  ${l.label}: ${l.url}`);
  }
  out.push("", "BongoPrompt");
  return out.join("\n");
}

function buildHtml(trip: TripRecord, f: ReturnType<typeof tripFacts>): string {
  const font = "font-family:Arial,Helvetica,sans-serif;";
  const heading = (text: string) =>
    `<h2 style="${font}font-size:13px;letter-spacing:1px;text-transform:uppercase;color:#7c3aed;margin:24px 0 8px">${esc(text)}</h2>`;
  const table = (list: Row[]) =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${list
      .map(
        (row) =>
          `<tr><td style="${font}font-size:14px;color:#64748b;padding:4px 12px 4px 0;vertical-align:top;white-space:nowrap">${esc(row.label)}</td>` +
          `<td style="${font}font-size:14px;color:#1e293b;padding:4px 0;text-align:right">${esc(row.value)}</td></tr>`
      )
      .join("")}</table>`;

  const guide = f.guide
    ? heading("Local guide") +
      `<p style="${font}font-size:14px;color:#1e293b;margin:0">${esc(f.guide.line)}</p>` +
      (f.guide.note ? `<p style="${font}font-size:13px;color:#64748b;margin:4px 0 0">${esc(f.guide.note)}</p>` : "")
    : "";

  const itinerary = f.itinerary.length
    ? heading("Day-by-day plan") +
      f.itinerary
        .map((d) => {
          const parts = [
            d.morning && `<strong>Morning:</strong> ${esc(d.morning)}`,
            d.afternoon && `<strong>Afternoon:</strong> ${esc(d.afternoon)}`,
            d.evening && `<strong>Evening:</strong> ${esc(d.evening)}`,
            d.food && `<span style="color:#7c3aed"><strong>Try:</strong> ${esc(d.food)}</span>`,
          ].filter(Boolean);
          return (
            `<p style="${font}font-size:15px;font-weight:bold;color:#1e293b;margin:16px 0 4px">Day ${esc(d.day)}</p>` +
            parts.map((p) => `<p style="${font}font-size:14px;color:#334155;margin:0 0 4px;line-height:1.5">${p}</p>`).join("")
          );
        })
        .join("")
    : "";

  const links = f.links.length
    ? `<div style="margin:20px 0 0">${f.links
        .map(
          (l) =>
            `<a href="${esc(l.url)}" style="${font}display:block;margin:0 0 8px;padding:12px 16px;border-radius:10px;background:#7c3aed;color:#ffffff;font-size:14px;font-weight:bold;text-decoration:none;text-align:center">${esc(l.label)}</a>`
        )
        .join("")}</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Your BongoPrompt trip ${esc(trip.id)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9">
<div style="max-width:560px;margin:0 auto;padding:16px">
  <div style="background:#ffffff;border-radius:16px;padding:24px">
    <p style="${font}font-size:13px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:#7c3aed;margin:0">BongoPrompt</p>
    <h1 style="${font}font-size:22px;color:#1e293b;margin:8px 0 4px">Your trip is saved</h1>
    <p style="${font}font-size:18px;font-weight:bold;color:#1e293b;margin:12px 0 4px">${esc(f.route)}</p>
    <p style="${font}font-size:14px;color:#475569;margin:0">${esc(f.dates)}</p>
    <p style="font-family:Consolas,Menlo,monospace;font-size:16px;font-weight:bold;color:#1e293b;margin:12px 0 0;padding:8px 12px;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:8px;display:inline-block">${esc(trip.id)}</p>

    ${heading("Trip")}
    ${table(f.tripRows)}
    ${heading("Transport")}
    ${table(f.transportRows)}
    ${heading("Hotel")}
    ${table(f.hotelRows)}
    ${guide}
    ${heading("Cost")}
    ${table(f.costRows)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-top:2px solid #e2e8f0;margin-top:8px">
      <tr><td style="${font}font-size:16px;font-weight:bold;color:#1e293b;padding:10px 0 0">Total estimate</td>
      <td style="${font}font-size:20px;font-weight:bold;color:#16a34a;padding:10px 0 0;text-align:right">${esc(f.total)}</td></tr>
    </table>
    ${itinerary}
    <p style="${font}font-size:13px;color:#64748b;margin:24px 0 0;line-height:1.5">Prices are estimates from the time you planned and may change. Nothing has been booked yet: book each part with the provider.</p>
    ${links}
  </div>
  <p style="${font}font-size:12px;color:#94a3b8;text-align:center;margin:16px 0 0">Sent by BongoPrompt because you saved this trip.</p>
</div>
</body>
</html>`;
}

/** Emails the trip summary to the traveller. Throws if sending fails; the caller logs it. */
export async function sendTripConfirmation(to: string, trip: TripRecord): Promise<void> {
  const facts = tripFacts(trip);
  await sendEmail({
    to,
    subject: `Your BongoPrompt trip ${trip.id}: ${facts.route}`,
    html: buildHtml(trip, facts),
    text: buildText(trip, facts),
  });
}
