import type { BookingPassengerInput, FlightSegmentInfo } from './types';

export interface ParsedPnrResult {
  pnrReference: string | null;
  carrierOrHotel: string | null;
  destination: string | null;
  title: string | null;
  travelDate: string | null;
  returnDate: string | null;
  flightNumber: string | null;
  departureTime: string | null;
  arrivalTime: string | null;
  cabinClass: 'ECONOMY' | 'BUSINESS' | 'FIRST' | null;
  segments: FlightSegmentInfo[];
  passengers: BookingPassengerInput[];
}

const AIRLINE_NAMES: Record<string, string> = {
  SV: 'الخطوط السعودية',
  XY: 'طيران ناس',
  F3: 'طيران أديل',
  EK: 'طيران الإمارات',
  FZ: 'فلاي دبي',
  QR: 'الخطوط القطرية',
  EY: 'الاتحاد للطيران',
  MS: 'مصر للطيران',
  RJ: 'الملكية الأردنية',
  GF: 'طيران الخليج',
  WY: 'الطيران العماني',
  KU: 'الخطوط الكويتية',
  TK: 'الخطوط التركية',
  PC: 'طيران بيجاسوس',
  BA: 'الخطوط البريطانية',
  LH: 'لوفتهانزا',
  AF: 'الخطوط الفرنسية',
  IA: 'الخطوط الجوية العراقية',
};

const GDS_MONTHS: Record<string, string> = {
  JAN: '01',
  FEB: '02',
  MAR: '03',
  APR: '04',
  MAY: '05',
  JUN: '06',
  JUL: '07',
  AUG: '08',
  SEP: '09',
  OCT: '10',
  NOV: '11',
  DEC: '12',
};

function parseGdsDateToken(token: string, referenceYear = new Date().getFullYear()): string | null {
  const isoMatch = token.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

  const slashMatch = token.match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
  if (slashMatch) return `${slashMatch[3]}-${slashMatch[2]}-${slashMatch[1]}`;

  const gdsMatch = token.toUpperCase().match(/\b(\d{2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{2})?\b/);
  if (!gdsMatch) return null;

  const day = gdsMatch[1];
  const month = GDS_MONTHS[gdsMatch[2]];
  if (!month) return null;

  const year = gdsMatch[3] ? `20${gdsMatch[3]}` : String(referenceYear);
  return `${year}-${month}-${day}`;
}

function normalizeGdsTimeToken(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const clean = raw.trim();
  const colonMatch = clean.match(/^(\d{2}):(\d{2})$/);
  if (colonMatch) return `${colonMatch[1]}:${colonMatch[2]}`;
  const compactMatch = clean.match(/^(\d{2})(\d{2})$/);
  if (compactMatch) {
    const h = Number(compactMatch[1]);
    const m = Number(compactMatch[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${compactMatch[1]}:${compactMatch[2]}`;
    }
  }
  return undefined;
}

function mapBookingClassToCabin(bookingClass?: string | null): 'ECONOMY' | 'BUSINESS' | 'FIRST' | undefined {
  if (!bookingClass) return undefined;
  const ch = bookingClass.trim().toUpperCase();
  if (['F', 'A', 'P'].includes(ch)) return 'FIRST';
  if (['J', 'C', 'D', 'I', 'Z'].includes(ch)) return 'BUSINESS';
  if (['Y', 'B', 'M', 'H', 'K', 'L', 'Q', 'V', 'S', 'N', 'O', 'T', 'W', 'E', 'U', 'G', 'X'].includes(ch)) {
    return 'ECONOMY';
  }
  return undefined;
}

export function parsePnrText(raw: string, referenceYear = new Date().getFullYear()): ParsedPnrResult {
  const text = (raw || '').trim();
  if (!text) {
    return {
      pnrReference: null,
      carrierOrHotel: null,
      destination: null,
      title: null,
      travelDate: null,
      returnDate: null,
      flightNumber: null,
      departureTime: null,
      arrivalTime: null,
      cabinClass: null,
      segments: [],
      passengers: [],
    };
  }

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 1. PNR Reference (e.g. PNR: XY8K9M, RLOC XY8K9M, or standalone 6-char upper alphanumeric on line 1)
  let pnrReference: string | null = null;
  const labeledPnr = text.match(/(?:PNR|RLOC|BOOKING REF|CONF|CONFIRMATION)\s*[:#-]?\s*([A-Z0-9]{6})\b/i);
  if (labeledPnr) {
    pnrReference = labeledPnr[1].toUpperCase();
  } else {
    const firstLineStandalone = lines[0]?.match(/\b([A-Z]{2}[A-Z0-9]{4}|[A-Z0-9]{5,6})\b/);
    if (firstLineStandalone && !/^\d+$/.test(firstLineStandalone[1])) {
      pnrReference = firstLineStandalone[1].toUpperCase();
    }
  }

  // 2. Passengers (Amadeus/Sabre format: 1.ALOTAIBI/KHALID MR  or 2.GHAMDI/SARA MRS)
  const passengers: BookingPassengerInput[] = [];
  const paxRegex = /(?:^|\s)\d+\.([A-Z'-]+)\/([A-Z\s'-]+?)(?:\s+(?:MR|MRS|MS|MISS|CHD|INF|MSTR)\b|\s*$|\s+\d+\.)/gi;
  let paxMatch: RegExpExecArray | null;
  while ((paxMatch = paxRegex.exec(text)) !== null) {
    const last = paxMatch[1].trim();
    const first = paxMatch[2].replace(/\b(MR|MRS|MS|MISS|CHD|INF|MSTR)\b/gi, '').trim();
    const fullName = `${first} ${last}`.replace(/\s+/g, ' ').trim();
    if (fullName && !passengers.some((p) => p.fullName === fullName)) {
      passengers.push({ fullName, passportNumber: '', nationality: '', passportExpiry: '' });
    }
  }

  // Also parse SSR DOCS passport lines (e.g. SSR DOCS SV HK1 P/SAU/P9842103/SAU/12MAY90/M/14MAY29/ALOTAIBI/KHALID)
  const docsRegex = /DOCS\s+[A-Z0-9]{2}\s+\w+\s+P\/([A-Z]{2,3})\/([A-Z0-9]+)\/([A-Z]{2,3})\/[^/]+\/[MFU]\/(\d{2}[A-Z]{3}\d{2})(?:\/([A-Z'-]+)\/([A-Z\s'-]+))?/gi;
  let docsMatch: RegExpExecArray | null;
  let docsIdx = 0;
  while ((docsMatch = docsRegex.exec(text)) !== null) {
    const nationality = docsMatch[3] || docsMatch[1];
    const passportNumber = docsMatch[2];
    const expiryIso = parseGdsDateToken(docsMatch[4], referenceYear) || '';
    const ssrName =
      docsMatch[5] && docsMatch[6]
        ? `${docsMatch[6].trim()} ${docsMatch[5].trim()}`.replace(/\s+/g, ' ')
        : null;

    if (ssrName) {
      const existing = passengers.find((p) => p.fullName.toUpperCase() === ssrName.toUpperCase());
      if (existing) {
        existing.passportNumber = passportNumber;
        existing.nationality = nationality;
        existing.passportExpiry = expiryIso;
      } else {
        passengers.push({
          fullName: ssrName,
          passportNumber,
          nationality,
          passportExpiry: expiryIso,
        });
      }
    } else if (passengers[docsIdx]) {
      passengers[docsIdx].passportNumber = passportNumber;
      passengers[docsIdx].nationality = nationality;
      passengers[docsIdx].passportExpiry = expiryIso;
    }
    docsIdx += 1;
  }

  // 3. Flight segments (e.g. SV 119 Y 20DEC RUHDXB HK1 0830 1135 or EK818 20DEC RUH DXB 08:30 12:10)
  const segmentRegex =
    /\b([A-Z0-9]{2})\s?(\d{2,4})\s+(?:([A-Z])\s+)?(\d{2}[A-Z]{3}(?:\d{2})?|\d{4}-\d{2}-\d{2})\s+(?:\d\s+)?([A-Z]{3})\s*[-→/>]?\s*([A-Z]{3})(?:[^\r\n]*?(\d{2}:?\d{2})\s+(\d{2}:?\d{2}))?/gi;
  const parsedSegments: FlightSegmentInfo[] = [];
  let segMatch: RegExpExecArray | null;
  while ((segMatch = segmentRegex.exec(text)) !== null) {
    const carrier = segMatch[1].toUpperCase();
    const bookingClass = segMatch[3] ? segMatch[3].toUpperCase() : undefined;
    const departureDate = parseGdsDateToken(segMatch[4], referenceYear) || '';
    const departureTime = normalizeGdsTimeToken(segMatch[7]);
    const arrivalTime = normalizeGdsTimeToken(segMatch[8]);
    parsedSegments.push({
      airlineCode: carrier,
      flightNumber: `${carrier} ${segMatch[2]}`,
      origin: segMatch[5].toUpperCase(),
      destination: segMatch[6].toUpperCase(),
      departureDate,
      departureTime,
      arrivalTime,
      cabinClass: mapBookingClassToCabin(bookingClass),
    });
  }

  let carrierOrHotel: string | null = null;
  let destination: string | null = null;
  let travelDate: string | null = null;
  let returnDate: string | null = null;
  let title: string | null = null;
  let flightNumber: string | null = null;
  let departureTime: string | null = null;
  let arrivalTime: string | null = null;
  let cabinClass: 'ECONOMY' | 'BUSINESS' | 'FIRST' | null = null;

  if (parsedSegments.length > 0) {
    const first = parsedSegments[0];
    const last = parsedSegments[parsedSegments.length - 1];
    const carrierCode = first.airlineCode || '';
    carrierOrHotel = AIRLINE_NAMES[carrierCode] || (carrierCode ? `خطوط ${carrierCode}` : null);
    const routePoints = [first.origin, ...parsedSegments.map((s) => s.destination)];
    destination = routePoints.join(' → ');
    travelDate = first.departureDate || null;
    if (parsedSegments.length > 1 && last.departureDate && last.departureDate !== first.departureDate) {
      returnDate = last.departureDate;
    }
    flightNumber = first.flightNumber;
    departureTime = first.departureTime || null;
    arrivalTime = first.arrivalTime || null;
    cabinClass = first.cabinClass || null;
    title = `حجز طيران (${parsedSegments.map((s) => s.flightNumber.replace(/\s+/g, '')).join(' / ')}) — ${first.origin} / ${first.destination}`;
  } else {
    // Fallback route extraction: e.g. RUH -> DXB or RUH-LHR
    const routeFallback = text.match(/\b([A-Z]{3})\s*(?:->|→|\/|-)\s*([A-Z]{3})\b/);
    if (routeFallback) {
      destination = `${routeFallback[1]} → ${routeFallback[2]}`;
    }
    // Fallback flight carrier & flightNumber
    const carrierFallback = text.match(/\b(SV|XY|F3|EK|FZ|QR|EY|MS|RJ|GF|WY|KU|TK|PC|BA|LH|AF|IA)\s?(\d{2,4})\b/i);
    if (carrierFallback) {
      const code = carrierFallback[1].toUpperCase();
      carrierOrHotel = AIRLINE_NAMES[code] || code;
      flightNumber = `${code} ${carrierFallback[2]}`;
    }
    // Fallback dates
    const allDates = text.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4}|\d{2}(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(?:\d{2})?)\b/gi);
    if (allDates && allDates.length > 0) {
      travelDate = parseGdsDateToken(allDates[0], referenceYear);
      if (allDates.length > 1) {
        const second = parseGdsDateToken(allDates[1], referenceYear);
        if (second && second !== travelDate) returnDate = second;
      }
    }
  }

  return {
    pnrReference,
    carrierOrHotel,
    destination,
    title,
    travelDate,
    returnDate,
    flightNumber,
    departureTime,
    arrivalTime,
    cabinClass,
    segments: parsedSegments,
    passengers,
  };
}
