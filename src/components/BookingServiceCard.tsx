import React, { useState } from 'react';
import {
  Building2,
  Car,
  Copy,
  Package,
  Plane,
  Sparkles,
  Stamp,
  Trash2,
} from 'lucide-react';
import {
  CURRENCY_LABELS_AR,
  SUPPLIER_COST_CURRENCIES,
  calculateNightsCount,
  convertForeignToBaseMinor,
  formatMoney,
  formatPlainDecimal,
  getExchangeRateDisplayConfig,
  resolveInputRateFromMultiplier,
  resolveMultiplierFromInputRate,
  toMinorUnits,
} from '../core/accounting';
import { parsePnrText } from '../core/pnrParser';
import type {
  BookingPassengerInput,
  BookingServiceDetails,
  BookingServiceItem,
  BookingServiceItemInput,
  BookingServiceType,
  FlightServiceDetails,
  HotelServiceDetails,
  PackageServiceDetails,
  Party,
  SellingCurrency,
  TransferServiceDetails,
  VisaServiceDetails,
} from '../core/types';

export interface ServiceDraftRow {
  uid: string;
  serviceType: BookingServiceType;
  supplierId: string;
  title: string;
  titleCustomized: boolean;
  destination: string;
  startDate: string;
  endDate: string;
  referenceCode: string;
  providerName: string;
  costCurrency: string;
  exchangeRate: string;
  costAmount: string;
  sellingAmount: string;
  flight: FlightServiceDetails;
  hotel: HotelServiceDetails;
  pkg: PackageServiceDetails;
  visa: VisaServiceDetails;
  transfer: TransferServiceDetails;
}

const SAMPLE_PNR_SNIPPET = `RP/RUH1A0980/RUH1A0980            AA/SU  26NOV26/1015Z   7K9M2X
  1.ALOTAIBI/KHALID MR   2.ALOTAIBI/NOURA MRS
  3  SV 113 Y 15DEC 2 RUHLHR HK2   0830 1315
  4  SV 114 Y 24DEC 4 LHRRUH HK2   1500 2345
  5 SSR DOCS SV HK1 P/SAU/P9842103/SAU/12MAY88/M/14MAY29/ALOTAIBI/KHALID`;

const SERVICE_TYPE_LABELS: Record<BookingServiceType, string> = {
  FLIGHT: 'تذكرة طيران',
  HOTEL: 'حجز فندق',
  PACKAGE: 'باقة سياحية',
  VISA: 'تأشيرة سفر',
  TRANSFER: 'نقل ومواصلات',
};

const VISA_TYPE_AR: Record<string, string> = {
  TOURIST: 'سياحية',
  UMRAH: 'عمرة',
  BUSINESS: 'عمل',
  SCHENGEN: 'شنغن',
  VISIT: 'زيارة',
};

let draftUidCounter = 1;
function nextDraftUid(): string {
  draftUidCounter += 1;
  return `srv-${Date.now()}-${draftUidCounter}`;
}

export function createServiceDraft(
  serviceType: BookingServiceType = 'FLIGHT',
  defaultSupplierId = '',
  defaultDate = new Date().toISOString().slice(0, 10),
  defaultCurrency = 'USD'
): ServiceDraftRow {
  return {
    uid: nextDraftUid(),
    serviceType,
    supplierId: defaultSupplierId,
    title: '',
    titleCustomized: false,
    destination: '',
    startDate: defaultDate,
    endDate: '',
    referenceCode: '',
    providerName: '',
    costCurrency: defaultCurrency,
    exchangeRate: '1',
    costAmount: '',
    sellingAmount: '',
    flight: {
      tripKind: 'ROUND_TRIP',
      cabinClass: 'ECONOMY',
      baggageAllowance: '',
    },
    hotel: {
      roomType: 'DOUBLE',
      roomsCount: 1,
      mealPlan: 'BED_BREAKFAST',
    },
    pkg: {
      hotelCategory: '5 نجوم',
      includesTransfer: true,
      activitiesSummary: '',
    },
    visa: {
      visaType: 'TOURIST',
      entryType: 'SINGLE',
      processingSpeed: 'STANDARD',
      appointmentDate: '',
    },
    transfer: {
      transferKind: 'AIRPORT_PICKUP',
      vehicleType: 'SEDAN',
      pickupLocation: '',
      dropoffLocation: '',
      pickupTime: '',
      flightNumber: '',
    },
  };
}

export function duplicateServiceDraft(source: ServiceDraftRow): ServiceDraftRow {
  return {
    ...source,
    uid: nextDraftUid(),
    flight: { ...source.flight },
    hotel: { ...source.hotel },
    pkg: { ...source.pkg },
    visa: { ...source.visa },
    transfer: { ...source.transfer },
  };
}

export function serviceItemToDraft(
  item: Partial<BookingServiceItem> & {
    serviceType: BookingServiceType;
    title: string;
    destination: string;
    startDate: string;
  },
  baseCurrencyCode = 'USD'
): ServiceDraftRow {
  const base = createServiceDraft(
    item.serviceType,
    item.supplierId ? String(item.supplierId) : '',
    item.startDate,
    item.costCurrency || baseCurrencyCode
  );
  const costCurr = item.costCurrency || baseCurrencyCode;
  const costInputRate =
    costCurr === baseCurrencyCode
      ? 1
      : resolveInputRateFromMultiplier(item.exchangeRate ?? 1, costCurr, baseCurrencyCode);
  const costForeignOrBase =
    costCurr === baseCurrencyCode
      ? (item.costMinor ?? 0)
      : (item.costForeignMinor && item.costForeignMinor > 0 ? item.costForeignMinor : (item.costMinor ?? 0));
  const sellCurr = item.sellingCurrency || baseCurrencyCode;
  const sellForeignOrBase =
    sellCurr === baseCurrencyCode
      ? (item.sellingMinor ?? 0)
      : (item.sellingForeignMinor && item.sellingForeignMinor > 0 ? item.sellingForeignMinor : (item.sellingMinor ?? 0));

  const details = (item.details || {}) as Record<string, unknown>;

  return {
    ...base,
    title: item.title || '',
    titleCustomized: Boolean(item.title),
    destination: item.destination || '',
    startDate: item.startDate || base.startDate,
    endDate: item.endDate || '',
    referenceCode: item.referenceCode || '',
    providerName: item.providerName || '',
    costCurrency: costCurr,
    exchangeRate: String(costInputRate),
    costAmount: costForeignOrBase > 0 ? formatPlainDecimal(costForeignOrBase) : '0',
    sellingAmount: sellForeignOrBase > 0 ? formatPlainDecimal(sellForeignOrBase) : '',
    flight: item.serviceType === 'FLIGHT' ? { ...base.flight, ...(details as FlightServiceDetails) } : base.flight,
    hotel: item.serviceType === 'HOTEL' ? { ...base.hotel, ...(details as HotelServiceDetails) } : base.hotel,
    pkg: item.serviceType === 'PACKAGE' ? { ...base.pkg, ...(details as PackageServiceDetails) } : base.pkg,
    visa: item.serviceType === 'VISA' ? { ...base.visa, ...(details as VisaServiceDetails) } : base.visa,
    transfer:
      item.serviceType === 'TRANSFER' ? { ...base.transfer, ...(details as TransferServiceDetails) } : base.transfer,
  };
}

export function computeDraftCostBaseMinor(draft: ServiceDraftRow, baseCurrencyCode = 'USD'): number {
  try {
    const enteredCostMinor = toMinorUnits(Number(draft.costAmount) || 0);
    if (draft.costCurrency === baseCurrencyCode) return enteredCostMinor;
    const inputRate = Number(draft.exchangeRate);
    if (!Number.isFinite(inputRate) || inputRate <= 0) return enteredCostMinor;
    const multiplier = resolveMultiplierFromInputRate(inputRate, draft.costCurrency, baseCurrencyCode);
    return convertForeignToBaseMinor(enteredCostMinor, multiplier);
  } catch {
    return 0;
  }
}

export function computeDraftSellingForeignMinor(draft: ServiceDraftRow): number {
  try {
    return toMinorUnits(Number(draft.sellingAmount) || 0);
  } catch {
    return 0;
  }
}

export function computeDraftSellingBaseMinor(
  draft: ServiceDraftRow,
  baseCurrencyCode = 'USD',
  sellingCurrency: SellingCurrency = 'USD',
  sellingInputRate = 1
): number {
  const foreignMinor = computeDraftSellingForeignMinor(draft);
  if (sellingCurrency === baseCurrencyCode) return foreignMinor;
  if (!Number.isFinite(sellingInputRate) || sellingInputRate <= 0) return foreignMinor;
  try {
    const multiplier = resolveMultiplierFromInputRate(sellingInputRate, sellingCurrency, baseCurrencyCode);
    return convertForeignToBaseMinor(foreignMinor, multiplier);
  } catch {
    return foreignMinor;
  }
}

export function computeDraftSellingMinor(draft: ServiceDraftRow): number {
  return computeDraftSellingForeignMinor(draft);
}

function buildAutoTitle(draft: ServiceDraftRow): string {
  if (draft.serviceType === 'FLIGHT') {
    if (draft.destination.trim()) return `تذكرة طيران — ${draft.destination.trim()}`;
    if (draft.providerName.trim()) return `تذكرة ${draft.providerName.trim()}`;
    return '';
  }
  if (draft.serviceType === 'HOTEL') {
    const hotel = draft.providerName.trim();
    const city = draft.destination.trim();
    if (hotel && city) return `إقامة ${hotel} — ${city}`;
    if (hotel) return `إقامة فندقية — ${hotel}`;
    if (city) return `إقامة فندقية — ${city}`;
    return '';
  }
  if (draft.serviceType === 'VISA') {
    const visaName = VISA_TYPE_AR[draft.visa.visaType || 'TOURIST'] || 'سفر';
    if (draft.destination.trim()) return `تأشيرة ${visaName} — ${draft.destination.trim()}`;
    return '';
  }
  if (draft.serviceType === 'TRANSFER') {
    const from = (draft.transfer.pickupLocation || '').trim();
    const to = (draft.transfer.dropoffLocation || '').trim();
    if (from && to) return `نقل: ${from} ← ${to}`;
    if (draft.destination.trim()) return `نقل ومواصلات — ${draft.destination.trim()}`;
    return '';
  }
  if (draft.destination.trim()) return `باقة سياحية — ${draft.destination.trim()}`;
  return '';
}

export function draftToServiceItemInput(
  draft: ServiceDraftRow,
  baseCurrencyCode = 'USD',
  sellingCurrency: SellingCurrency = 'USD',
  sellingInputRate = 1
): BookingServiceItemInput {
  const costForeignMinor = toMinorUnits(draft.costAmount || '0');
  const costInputRate = draft.costCurrency === baseCurrencyCode ? 1 : Number(draft.exchangeRate || '1');
  const costExchangeMultiplier =
    draft.costCurrency === baseCurrencyCode
      ? 1
      : resolveMultiplierFromInputRate(costInputRate, draft.costCurrency, baseCurrencyCode);
  const costMinor = computeDraftCostBaseMinor(draft, baseCurrencyCode);

  const sellingForeignMinor = computeDraftSellingForeignMinor(draft);
  const sellingExchangeRate =
    sellingCurrency === baseCurrencyCode
      ? 1
      : resolveMultiplierFromInputRate(sellingInputRate, sellingCurrency, baseCurrencyCode);
  const sellingMinor =
    sellingCurrency === baseCurrencyCode
      ? sellingForeignMinor
      : convertForeignToBaseMinor(sellingForeignMinor, sellingExchangeRate);

  let details: BookingServiceDetails | null = null;
  let destination = draft.destination.trim();
  let endDate: string | null = draft.endDate ? draft.endDate.trim() : null;

  if (draft.serviceType === 'FLIGHT') {
    if (draft.flight.tripKind === 'ONE_WAY') {
      endDate = null;
    }
    details = {
      tripKind: draft.flight.tripKind || 'ROUND_TRIP',
      cabinClass: draft.flight.cabinClass || 'ECONOMY',
      baggageAllowance: (draft.flight.baggageAllowance || '').trim() || undefined,
      flightNumber: (draft.flight.flightNumber || '').trim() || undefined,
      departureTime: (draft.flight.departureTime || '').trim() || undefined,
      arrivalTime: (draft.flight.arrivalTime || '').trim() || undefined,
      terminal: (draft.flight.terminal || '').trim() || undefined,
      legs: Array.isArray(draft.flight.legs) && draft.flight.legs.length > 0 ? draft.flight.legs : undefined,
    };
  } else if (draft.serviceType === 'HOTEL') {
    const nights = calculateNightsCount(draft.startDate, endDate);
    details = {
      roomType: draft.hotel.roomType || 'DOUBLE',
      roomsCount: Number(draft.hotel.roomsCount) || 1,
      nightsCount: nights > 0 ? nights : undefined,
      mealPlan: draft.hotel.mealPlan || 'BED_BREAKFAST',
      confirmationNumber: (draft.hotel.confirmationNumber || '').trim() || undefined,
      checkInTime: (draft.hotel.checkInTime || '').trim() || undefined,
      checkOutTime: (draft.hotel.checkOutTime || '').trim() || undefined,
      hotelAddress: (draft.hotel.hotelAddress || '').trim() || undefined,
    };
  } else if (draft.serviceType === 'PACKAGE') {
    const nights = calculateNightsCount(draft.startDate, endDate);
    details = {
      hotelCategory: (draft.pkg.hotelCategory || '').trim() || undefined,
      nightsCount: nights > 0 ? nights : undefined,
      includesTransfer: Boolean(draft.pkg.includesTransfer),
      activitiesSummary: (draft.pkg.activitiesSummary || '').trim() || undefined,
    };
  } else if (draft.serviceType === 'VISA') {
    endDate = null;
    details = {
      visaType: draft.visa.visaType || 'TOURIST',
      entryType: draft.visa.entryType || 'SINGLE',
      processingSpeed: draft.visa.processingSpeed || 'STANDARD',
      appointmentDate: (draft.visa.appointmentDate || '').trim() || undefined,
    };
  } else if (draft.serviceType === 'TRANSFER') {
    endDate = null;
    const pickup = (draft.transfer.pickupLocation || '').trim();
    const dropoff = (draft.transfer.dropoffLocation || '').trim();
    if (!destination && (pickup || dropoff)) {
      destination = [pickup, dropoff].filter(Boolean).join(' → ');
    }
    details = {
      transferKind: draft.transfer.transferKind || 'AIRPORT_PICKUP',
      vehicleType: draft.transfer.vehicleType || 'SEDAN',
      pickupLocation: pickup || undefined,
      dropoffLocation: dropoff || undefined,
      pickupTime: (draft.transfer.pickupTime || '').trim() || undefined,
      flightNumber: (draft.transfer.flightNumber || '').trim() || undefined,
    };
  }

  const effectiveTitle = draft.title.trim() || buildAutoTitle(draft);

  return {
    serviceType: draft.serviceType,
    supplierId: draft.supplierId ? Number(draft.supplierId) : null,
    title: effectiveTitle,
    destination,
    startDate: draft.startDate,
    endDate,
    referenceCode: draft.referenceCode.trim() || null,
    providerName: draft.providerName.trim() || null,
    costCurrency: draft.costCurrency,
    exchangeRate: costExchangeMultiplier,
    costForeignMinor,
    costMinor,
    sellingCurrency,
    sellingExchangeRate,
    sellingForeignMinor,
    sellingMinor,
    details,
  };
}

function renderServiceIcon(serviceType: BookingServiceType) {
  switch (serviceType) {
    case 'FLIGHT':
      return <Plane className="w-4 h-4 text-teal-700 shrink-0" />;
    case 'HOTEL':
      return <Building2 className="w-4 h-4 text-teal-700 shrink-0" />;
    case 'PACKAGE':
      return <Package className="w-4 h-4 text-teal-700 shrink-0" />;
    case 'VISA':
      return <Stamp className="w-4 h-4 text-teal-700 shrink-0" />;
    case 'TRANSFER':
      return <Car className="w-4 h-4 text-teal-700 shrink-0" />;
  }
}

interface BookingServiceCardProps {
  index: number;
  draft: ServiceDraftRow;
  suppliers: Party[];
  baseCurrencyCode: string;
  sellingCurrency: SellingCurrency;
  sellingExchangeRateInput: number;
  canRemove: boolean;
  financialLocked?: boolean;
  hideCostAndProfit?: boolean;
  onChange: (uid: string, updater: (prev: ServiceDraftRow) => ServiceDraftRow) => void;
  onDuplicate: (uid: string) => void;
  onRemove: (uid: string) => void;
  onApplyParsedPassengers: (passengers: BookingPassengerInput[]) => void;
}

export function BookingServiceCard({
  index,
  draft,
  suppliers,
  baseCurrencyCode,
  sellingCurrency,
  sellingExchangeRateInput,
  canRemove,
  financialLocked = false,
  hideCostAndProfit = false,
  onChange,
  onDuplicate,
  onRemove,
  onApplyParsedPassengers,
}: BookingServiceCardProps) {
  const [showPnrImport, setShowPnrImport] = useState(false);
  const [pnrRawText, setPnrRawText] = useState('');
  const [pnrFeedback, setPnrFeedback] = useState<string | null>(null);

  const patchDraft = (partial: Partial<ServiceDraftRow>) => {
    onChange(draft.uid, (prev) => {
      const next = { ...prev, ...partial };
      if (!next.titleCustomized && partial.title === undefined) {
        next.title = buildAutoTitle(next);
      }
      return next;
    });
  };

  const handleServiceTypeChange = (nextType: BookingServiceType) => {
    setShowPnrImport(false);
    setPnrFeedback(null);
    onChange(draft.uid, (prev) => {
      const next: ServiceDraftRow = {
        ...prev,
        serviceType: nextType,
      };
      if (!next.titleCustomized) {
        next.title = buildAutoTitle(next);
      }
      return next;
    });
  };

  const handleCurrencyChange = (nextCurrency: string) => {
    const rateCfg = getExchangeRateDisplayConfig(nextCurrency, baseCurrencyCode);
    patchDraft({
      costCurrency: nextCurrency,
      exchangeRate: String(rateCfg.defaultInputRate),
    });
  };

  const handleParsePnr = () => {
    setPnrFeedback(null);
    const parsed = parsePnrText(pnrRawText);
    if (
      !parsed.pnrReference &&
      !parsed.destination &&
      !parsed.travelDate &&
      parsed.passengers.length === 0
    ) {
      setPnrFeedback('تعذر استخراج بيانات PNR واضحة من النص المدخل. تأكد من لصق سطور Amadeus أو Sabre.');
      return;
    }

    onChange(draft.uid, (prev) => {
      const nextTripKind: 'ROUND_TRIP' | 'ONE_WAY' = parsed.returnDate ? 'ROUND_TRIP' : prev.flight.tripKind || 'ROUND_TRIP';
      return {
        ...prev,
        serviceType: 'FLIGHT',
        referenceCode: parsed.pnrReference || prev.referenceCode,
        providerName: parsed.carrierOrHotel || prev.providerName,
        destination: parsed.destination || prev.destination,
        startDate: parsed.travelDate || prev.startDate,
        endDate: parsed.returnDate || prev.endDate,
        title: parsed.title || prev.title,
        titleCustomized: Boolean(parsed.title) || prev.titleCustomized,
        flight: {
          ...prev.flight,
          tripKind: nextTripKind,
          cabinClass: parsed.cabinClass || prev.flight.cabinClass,
          flightNumber: parsed.flightNumber || prev.flight.flightNumber,
          departureTime: parsed.departureTime || prev.flight.departureTime,
          arrivalTime: parsed.arrivalTime || prev.flight.arrivalTime,
          legs: parsed.segments && parsed.segments.length > 0 ? parsed.segments : prev.flight.legs,
        },
      };
    });

    if (parsed.passengers.length > 0) {
      onApplyParsedPassengers(parsed.passengers);
    }

    const segCount = parsed.segments?.length || 0;
    setPnrFeedback(
      `تم استيراد ${parsed.passengers.length} مسافر${segCount > 0 ? ` · ${segCount} رحلات جوية` : ''}${parsed.pnrReference ? ` · PNR: ${parsed.pnrReference}` : ''}${parsed.destination ? ` · المسار: ${parsed.destination}` : ''}`
    );
    setShowPnrImport(false);
  };

  const costRateCfg = getExchangeRateDisplayConfig(draft.costCurrency, baseCurrencyCode);
  const baseCostMinor = computeDraftCostBaseMinor(draft, baseCurrencyCode);
  const sellingForeignMinor = computeDraftSellingForeignMinor(draft);
  const sellingBaseMinor = computeDraftSellingBaseMinor(
    draft,
    baseCurrencyCode,
    sellingCurrency,
    sellingExchangeRateInput
  );
  const profitMinor = sellingBaseMinor - baseCostMinor;
  const nightsCount =
    draft.serviceType === 'HOTEL' || draft.serviceType === 'PACKAGE'
      ? calculateNightsCount(draft.startDate, draft.endDate)
      : 0;

  return (
    <div
      data-testid={`service-card-${index}`}
      className="border border-slate-200 rounded-xl bg-white overflow-hidden"
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-50 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold bg-teal-50 text-teal-800 border border-teal-200 rounded-md">
            {renderServiceIcon(draft.serviceType)}
            <span>الخدمة #{index + 1}</span>
          </span>

          <select
            aria-label={`نوع الخدمة رقم ${index + 1}`}
            value={draft.serviceType}
            onChange={(e) => handleServiceTypeChange(e.target.value as BookingServiceType)}
            disabled={financialLocked}
            className="px-3 py-1.5 text-sm font-semibold border border-slate-300 rounded-lg bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
          >
            <option value="FLIGHT">{SERVICE_TYPE_LABELS.FLIGHT}</option>
            <option value="HOTEL">{SERVICE_TYPE_LABELS.HOTEL}</option>
            <option value="PACKAGE">{SERVICE_TYPE_LABELS.PACKAGE}</option>
            <option value="VISA">{SERVICE_TYPE_LABELS.VISA}</option>
            <option value="TRANSFER">{SERVICE_TYPE_LABELS.TRANSFER}</option>
          </select>

          {nightsCount > 0 && (
            <span className="px-2 py-1 text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded-md">
              {nightsCount} {nightsCount === 1 ? 'ليلة' : nightsCount === 2 ? 'ليلتان' : nightsCount <= 10 ? 'ليالٍ' : 'ليلة'}
            </span>
          )}
        </div>

        {!financialLocked && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onDuplicate(draft.uid)}
              aria-label={`نسخ الخدمة رقم ${index + 1}`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>تكرار</span>
            </button>
            {canRemove && (
              <button
                type="button"
                onClick={() => onRemove(draft.uid)}
                aria-label={`حذف الخدمة رقم ${index + 1}`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-md cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>حذف</span>
              </button>
            )}
          </div>
        )}
      </div>

      <div className="p-4 space-y-4">
        {/* GDS / PNR Import Bar — Flights Only */}
        {draft.serviceType === 'FLIGHT' && !financialLocked && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Sparkles className="w-4 h-4 text-teal-700" />
                <span>استيراد تلقائي من نص GDS (Amadeus / Sabre PNR)</span>
              </div>
              <button
                type="button"
                onClick={() => setShowPnrImport((v) => !v)}
                className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
              >
                {showPnrImport ? 'إخفاء محرر PNR' : 'لصق نص حجز GDS'}
              </button>
            </div>

            {pnrFeedback && (
              <div className="mt-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1.5">
                {pnrFeedback}
              </div>
            )}

            {showPnrImport && (
              <div className="mt-3 space-y-2">
                <textarea
                  rows={4}
                  value={pnrRawText}
                  onChange={(e) => setPnrRawText(e.target.value)}
                  dir="ltr"
                  placeholder="الصق هنا نص الـ PNR من نظام أماديوس أو سيبر..."
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-left"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setPnrRawText(SAMPLE_PNR_SNIPPET)}
                    className="text-xs text-slate-600 hover:text-slate-900 underline cursor-pointer"
                  >
                    إدراج مثال PNR جاهز
                  </button>
                  <button
                    type="button"
                    onClick={handleParsePnr}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                  >
                    تحليل وتعبئة الحقول تلقائياً
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Service-Specific Fields */}
        {draft.serviceType === 'FLIGHT' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">خط السير / المسار</label>
                <input
                  type="text"
                  value={draft.destination}
                  onChange={(e) => patchDraft({ destination: e.target.value })}
                  placeholder="مثال: RUH → LHR → RUH"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">وصف التذكرة</label>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => patchDraft({ title: e.target.value, titleCustomized: e.target.value.trim().length > 0 })}
                  placeholder="تذكرة طيران الرياض - لندن"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الناقل الجوي (شركة الطيران)</label>
                <input
                  type="text"
                  value={draft.providerName}
                  onChange={(e) => patchDraft({ providerName: e.target.value })}
                  placeholder="مثال: الخطوط السعودية / طيران الإمارات"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">نوع الرحلة</label>
                <select
                  value={draft.flight.tripKind || 'ROUND_TRIP'}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      endDate: e.target.value === 'ONE_WAY' ? '' : prev.endDate,
                      flight: { ...prev.flight, tripKind: e.target.value as 'ROUND_TRIP' | 'ONE_WAY' },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ROUND_TRIP">ذهاب وعودة</option>
                  <option value="ONE_WAY">ذهاب فقط</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ المغادرة</label>
                <input
                  type="date"
                  value={draft.startDate}
                  onChange={(e) => patchDraft({ startDate: e.target.value })}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              {draft.flight.tripKind !== 'ONE_WAY' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ العودة</label>
                  <input
                    type="date"
                    value={draft.endDate}
                    onChange={(e) => patchDraft({ endDate: e.target.value })}
                    className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">رقم PNR</label>
                <input
                  type="text"
                  value={draft.referenceCode}
                  onChange={(e) => patchDraft({ referenceCode: e.target.value.toUpperCase() })}
                  placeholder="7K9M2X"
                  dir="ltr"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono text-left"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">درجة السفر</label>
                <select
                  value={draft.flight.cabinClass || 'ECONOMY'}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      flight: {
                        ...prev.flight,
                        cabinClass: e.target.value as 'ECONOMY' | 'BUSINESS' | 'FIRST',
                      },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ECONOMY">السياحية</option>
                  <option value="BUSINESS">رجال الأعمال</option>
                  <option value="FIRST">الدرجة الأولى</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الأمتعة المسموحة</label>
                <input
                  type="text"
                  value={draft.flight.baggageAllowance || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      flight: { ...prev.flight, baggageAllowance: e.target.value },
                    }))
                  }
                  placeholder="30 كجم + 7 يدوية"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">رقم الرحلة (Flight #)</label>
                <input
                  type="text"
                  value={draft.flight.flightNumber || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      flight: { ...prev.flight, flightNumber: e.target.value.toUpperCase() },
                    }))
                  }
                  placeholder="SV 113"
                  dir="ltr"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono text-left"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">وقت الإقلاع</label>
                <input
                  type="time"
                  value={draft.flight.departureTime || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      flight: { ...prev.flight, departureTime: e.target.value },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">وقت الوصول</label>
                <input
                  type="time"
                  value={draft.flight.arrivalTime || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      flight: { ...prev.flight, arrivalTime: e.target.value },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الصالة (Terminal)</label>
                <input
                  type="text"
                  value={draft.flight.terminal || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      flight: { ...prev.flight, terminal: e.target.value },
                    }))
                  }
                  placeholder="T5 / صالة 1"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {Array.isArray(draft.flight.legs) && draft.flight.legs.length > 0 && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span>مقاطع الرحلات المستخرجة ({draft.flight.legs.length})</span>
                  {!financialLocked && (
                    <button
                      type="button"
                      onClick={() =>
                        onChange(draft.uid, (prev) => ({
                          ...prev,
                          flight: { ...prev.flight, legs: undefined },
                        }))
                      }
                      className="text-[11px] text-slate-500 hover:text-red-700 underline cursor-pointer"
                    >
                      مسح المقاطع
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.flight.legs.map((leg, lIdx) => (
                    <span
                      key={lIdx}
                      dir="ltr"
                      className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded text-slate-800"
                    >
                      <strong className="text-teal-800">{leg.flightNumber}</strong>
                      <span>
                        {leg.origin}→{leg.destination}
                      </span>
                      <span className="text-slate-500">{leg.departureDate}</span>
                      {leg.departureTime && (
                        <span className="text-slate-600">
                          {leg.departureTime}
                          {leg.arrivalTime ? `-${leg.arrivalTime}` : ''}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {draft.serviceType === 'HOTEL' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">اسم الفندق</label>
                <input
                  type="text"
                  value={draft.providerName}
                  onChange={(e) => patchDraft({ providerName: e.target.value })}
                  placeholder="مثال: فندق فور سيزونز / فيرمونت"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">المدينة / الموقع</label>
                <input
                  type="text"
                  value={draft.destination}
                  onChange={(e) => patchDraft({ destination: e.target.value })}
                  placeholder="مثال: لندن / مكة المكرمة / دبي"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">عنوان الإقامة</label>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => patchDraft({ title: e.target.value, titleCustomized: e.target.value.trim().length > 0 })}
                  placeholder="يُملأ تلقائياً من اسم الفندق والمدينة"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ الدخول (Check-in)</label>
                <input
                  type="date"
                  value={draft.startDate}
                  onChange={(e) => patchDraft({ startDate: e.target.value })}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ المغادرة (Check-out)</label>
                <input
                  type="date"
                  value={draft.endDate}
                  onChange={(e) => patchDraft({ endDate: e.target.value })}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">نوع الغرفة</label>
                <select
                  value={draft.hotel.roomType || 'DOUBLE'}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      hotel: {
                        ...prev.hotel,
                        roomType: e.target.value as 'SINGLE' | 'DOUBLE' | 'TRIPLE' | 'SUITE',
                      },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="SINGLE">غرفة مفردة</option>
                  <option value="DOUBLE">غرفة مزدوجة</option>
                  <option value="TRIPLE">غرفة ثلاثية</option>
                  <option value="SUITE">جناح فندقي</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">عدد الغرف</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={draft.hotel.roomsCount ?? 1}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      hotel: { ...prev.hotel, roomsCount: Math.max(1, Number(e.target.value) || 1) },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">نظام الوجبات</label>
                <select
                  value={draft.hotel.mealPlan || 'BED_BREAKFAST'}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      hotel: {
                        ...prev.hotel,
                        mealPlan: e.target.value as HotelServiceDetails['mealPlan'],
                      },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ROOM_ONLY">غرفة فقط</option>
                  <option value="BED_BREAKFAST">شامل الإفطار</option>
                  <option value="HALF_BOARD">نصف إقامة</option>
                  <option value="FULL_BOARD">إقامة كاملة</option>
                  <option value="ALL_INCLUSIVE">شامل كلياً</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">رقم التأكيد (Voucher)</label>
                <input
                  type="text"
                  value={draft.referenceCode}
                  onChange={(e) => patchDraft({ referenceCode: e.target.value })}
                  placeholder="HTL-89412"
                  dir="ltr"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono text-left"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">رقم تأكيد الفندق (Hotel Conf.)</label>
                <input
                  type="text"
                  value={draft.hotel.confirmationNumber || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      hotel: { ...prev.hotel, confirmationNumber: e.target.value },
                    }))
                  }
                  placeholder="CONF-55210"
                  dir="ltr"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono text-left"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">وقت الدخول (Check-in)</label>
                <input
                  type="time"
                  value={draft.hotel.checkInTime || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      hotel: { ...prev.hotel, checkInTime: e.target.value },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">وقت المغادرة (Check-out)</label>
                <input
                  type="time"
                  value={draft.hotel.checkOutTime || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      hotel: { ...prev.hotel, checkOutTime: e.target.value },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">عنوان الفندق التفصيلي</label>
                <input
                  type="text"
                  value={draft.hotel.hotelAddress || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      hotel: { ...prev.hotel, hotelAddress: e.target.value },
                    }))
                  }
                  placeholder="الشارع / المنطقة / معلم قريب"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>
        )}

        {draft.serviceType === 'PACKAGE' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">عنوان الباقة السياحية</label>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => patchDraft({ title: e.target.value, titleCustomized: e.target.value.trim().length > 0 })}
                  placeholder="مثال: باقة شرم الشيخ 5 نجوم شاملة الجولات"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الوجهة الرئيسية</label>
                <input
                  type="text"
                  value={draft.destination}
                  onChange={(e) => patchDraft({ destination: e.target.value })}
                  placeholder="مثال: طرابزون وأوزنجول / شرم الشيخ"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الفندق الرئيسي / المنظم</label>
                <input
                  type="text"
                  value={draft.providerName}
                  onChange={(e) => patchDraft({ providerName: e.target.value })}
                  placeholder="ريكسوس بريميوم / الوكيل المحلي"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ البداية</label>
                <input
                  type="date"
                  value={draft.startDate}
                  onChange={(e) => patchDraft({ startDate: e.target.value })}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ النهاية</label>
                <input
                  type="date"
                  value={draft.endDate}
                  onChange={(e) => patchDraft({ endDate: e.target.value })}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">تصنيف الإقامة</label>
                <input
                  type="text"
                  value={draft.pkg.hotelCategory || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      pkg: { ...prev.pkg, hotelCategory: e.target.value },
                    }))
                  }
                  placeholder="5 نجوم / منتجع"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">مرجع البرنامج</label>
                <input
                  type="text"
                  value={draft.referenceCode}
                  onChange={(e) => patchDraft({ referenceCode: e.target.value })}
                  placeholder="PKG-402"
                  dir="ltr"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono text-left"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft.pkg.includesTransfer)}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      pkg: { ...prev.pkg, includesTransfer: e.target.checked },
                    }))
                  }
                  className="rounded border-slate-300 text-teal-700"
                />
                <span>شاملة التوصيل</span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">الأنشطة والجولات المشمولة</label>
              <input
                type="text"
                value={draft.pkg.activitiesSummary || ''}
                onChange={(e) =>
                  onChange(draft.uid, (prev) => ({
                    ...prev,
                    pkg: { ...prev.pkg, activitiesSummary: e.target.value },
                  }))
                }
                placeholder="مثال: استقبال مطار، إفطار يومي، 3 جولات سياحية مع مرشد"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        )}

        {draft.serviceType === 'VISA' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الدولة المطلوبة للتأشيرة</label>
                <input
                  type="text"
                  value={draft.destination}
                  onChange={(e) => patchDraft({ destination: e.target.value })}
                  placeholder="مثال: فرنسا (شنغن) / بريطانيا / أمريكا"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">وصف التأشيرة</label>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => patchDraft({ title: e.target.value, titleCustomized: e.target.value.trim().length > 0 })}
                  placeholder="يُملأ تلقائياً من الدولة ونوع التأشيرة"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">جهة التقديم / السفارة / المكتب</label>
                <input
                  type="text"
                  value={draft.providerName}
                  onChange={(e) => patchDraft({ providerName: e.target.value })}
                  placeholder="مثال: مركز VFS Global / السفارة"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">نوع التأشيرة</label>
                <select
                  value={draft.visa.visaType || 'TOURIST'}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => {
                      const next: ServiceDraftRow = {
                        ...prev,
                        visa: { ...prev.visa, visaType: e.target.value as VisaServiceDetails['visaType'] },
                      };
                      if (!next.titleCustomized) next.title = buildAutoTitle(next);
                      return next;
                    })
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TOURIST">سياحية</option>
                  <option value="SCHENGEN">شنغن</option>
                  <option value="UMRAH">عمرة</option>
                  <option value="BUSINESS">عمل / تجارية</option>
                  <option value="VISIT">زيارة</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">مرات الدخول</label>
                <select
                  value={draft.visa.entryType || 'SINGLE'}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      visa: { ...prev.visa, entryType: e.target.value as 'SINGLE' | 'MULTIPLE' },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="SINGLE">سفرة واحدة</option>
                  <option value="MULTIPLE">دخول متعدد</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">سرعة المعالجة</label>
                <select
                  value={draft.visa.processingSpeed || 'STANDARD'}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      visa: { ...prev.visa, processingSpeed: e.target.value as 'STANDARD' | 'EXPRESS' },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="STANDARD">عادية</option>
                  <option value="EXPRESS">مستعجلة VIP</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ السفر المتوقع</label>
                <input
                  type="date"
                  value={draft.startDate}
                  onChange={(e) => patchDraft({ startDate: e.target.value })}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">موعد البصمة / السفارة</label>
                <input
                  type="date"
                  value={draft.visa.appointmentDate || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      visa: { ...prev.visa, appointmentDate: e.target.value },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">رقم الطلب / المرجع</label>
                <input
                  type="text"
                  value={draft.referenceCode}
                  onChange={(e) => patchDraft({ referenceCode: e.target.value })}
                  placeholder="VFS-9012"
                  dir="ltr"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono text-left"
                />
              </div>
            </div>
          </div>
        )}

        {draft.serviceType === 'TRANSFER' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">نقطة الاستلام / الانطلاق</label>
                <input
                  type="text"
                  value={draft.transfer.pickupLocation || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => {
                      const pickup = e.target.value;
                      const dropoff = prev.transfer.dropoffLocation || '';
                      const autoDest = [pickup.trim(), dropoff.trim()].filter(Boolean).join(' → ');
                      const next: ServiceDraftRow = {
                        ...prev,
                        destination: autoDest || prev.destination,
                        transfer: { ...prev.transfer, pickupLocation: pickup },
                      };
                      if (!next.titleCustomized) next.title = buildAutoTitle(next);
                      return next;
                    })
                  }
                  placeholder="مثال: مطار هيثرو - صالة 4"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">نقطة التوصيل / الوصول</label>
                <input
                  type="text"
                  value={draft.transfer.dropoffLocation || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => {
                      const dropoff = e.target.value;
                      const pickup = prev.transfer.pickupLocation || '';
                      const autoDest = [pickup.trim(), dropoff.trim()].filter(Boolean).join(' → ');
                      const next: ServiceDraftRow = {
                        ...prev,
                        destination: autoDest || prev.destination,
                        transfer: { ...prev.transfer, dropoffLocation: dropoff },
                      };
                      if (!next.titleCustomized) next.title = buildAutoTitle(next);
                      return next;
                    })
                  }
                  placeholder="مثال: فندق فور سيزونز لندن"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">شركة النقل / اسم السائق</label>
                <input
                  type="text"
                  value={draft.providerName}
                  onChange={(e) => patchDraft({ providerName: e.target.value })}
                  placeholder="مثال: شركة النقل السياحي VIP"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">نوع الخدمة</label>
                <select
                  value={draft.transfer.transferKind || 'AIRPORT_PICKUP'}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      transfer: {
                        ...prev.transfer,
                        transferKind: e.target.value as TransferServiceDetails['transferKind'],
                      },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="AIRPORT_PICKUP">استقبال من المطار</option>
                  <option value="AIRPORT_DROPOFF">توصيل إلى المطار</option>
                  <option value="CITY_TO_CITY">انتقال بين المدن</option>
                  <option value="DAILY_CHARTER">سيارة بسائق يومي</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">نوع المركبة</label>
                <select
                  value={draft.transfer.vehicleType || 'SEDAN'}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      transfer: {
                        ...prev.transfer,
                        vehicleType: e.target.value as TransferServiceDetails['vehicleType'],
                      },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="SEDAN">سيدان VIP</option>
                  <option value="SUV">دفع رباعي</option>
                  <option value="FAMILY_VAN">فان عائلي</option>
                  <option value="BUS">حافلة سياحية</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ النقل</label>
                <input
                  type="date"
                  value={draft.startDate}
                  onChange={(e) => patchDraft({ startDate: e.target.value })}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">وقت الاستلام</label>
                <input
                  type="time"
                  value={draft.transfer.pickupTime || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      transfer: { ...prev.transfer, pickupTime: e.target.value },
                    }))
                  }
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">رقم الرحلة (للمتابعة)</label>
                <input
                  type="text"
                  value={draft.transfer.flightNumber || ''}
                  onChange={(e) =>
                    onChange(draft.uid, (prev) => ({
                      ...prev,
                      transfer: { ...prev.transfer, flightNumber: e.target.value.toUpperCase() },
                    }))
                  }
                  placeholder="SV 113"
                  dir="ltr"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono text-left"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">مرجع التوصيل</label>
                <input
                  type="text"
                  value={draft.referenceCode}
                  onChange={(e) => patchDraft({ referenceCode: e.target.value })}
                  placeholder="TRF-301"
                  dir="ltr"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono text-left"
                />
              </div>
            </div>
          </div>
        )}

        {/* Per-Service Supplier & Financial Pricing */}
        <div className="pt-3 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-6 gap-3 items-end">
          {!hideCostAndProfit && (
            <>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  مورد هذه الخدمة (اختياري)
                </label>
                <select
                  aria-label={`مورد الخدمة رقم ${index + 1}`}
                  value={draft.supplierId}
                  onChange={(e) => patchDraft({ supplierId: e.target.value })}
                  disabled={financialLocked}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 disabled:text-slate-500"
                >
                  <option value="">-- بدون مورد محدد --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">عملة المورد</label>
                <select
                  aria-label={`عملة التكلفة للخدمة رقم ${index + 1}`}
                  value={draft.costCurrency}
                  onChange={(e) => handleCurrencyChange(e.target.value)}
                  disabled={financialLocked}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono disabled:bg-slate-100"
                >
                  {SUPPLIER_COST_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code} — {code === 'IQD' ? 'دينار' : code === 'USD' ? 'دولار' : code === 'EUR' ? 'يورو' : 'ر.س'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  تكلفة المورد ({draft.costCurrency})
                </label>
                <input
                  aria-label={`تكلفة المورد للخدمة رقم ${index + 1}`}
                  type="number"
                  step="0.01"
                  min="0"
                  value={draft.costAmount}
                  onChange={(e) => patchDraft({ costAmount: e.target.value })}
                  disabled={financialLocked}
                  placeholder="0.00"
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1 truncate" title={costRateCfg.label}>
                  {draft.costCurrency === baseCurrencyCode ? `سعر الصرف (${baseCurrencyCode})` : costRateCfg.label}
                </label>
                <input
                  aria-label={`سعر الصرف للخدمة رقم ${index + 1}`}
                  type="number"
                  step="any"
                  min="0.000001"
                  value={draft.exchangeRate}
                  onChange={(e) => patchDraft({ exchangeRate: e.target.value })}
                  disabled={financialLocked || draft.costCurrency === baseCurrencyCode}
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                />
              </div>
            </>
          )}

          <div className={hideCostAndProfit ? 'col-span-2 sm:col-span-2' : ''}>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              سعر البيع ({sellingCurrency})
            </label>
            <input
              aria-label={`سعر البيع للخدمة رقم ${index + 1}`}
              type="number"
              step="0.01"
              min="0.01"
              value={draft.sellingAmount}
              onChange={(e) => patchDraft({ sellingAmount: e.target.value })}
              disabled={financialLocked}
              placeholder="0.00"
              className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              required
            />
          </div>
        </div>

        {/* Per-Service Margin Preview */}
        {!hideCostAndProfit && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <span className="text-slate-600">
              التكلفة المعادلة: <strong className="font-mono text-slate-900" dir="ltr">{formatMoney(baseCostMinor, baseCurrencyCode)}</strong>
            </span>
            <span className="text-slate-600">
              البيع قبل الضريبة:{' '}
              <strong className="font-mono text-slate-900" dir="ltr">
                {formatMoney(sellingBaseMinor, baseCurrencyCode)}
              </strong>
              {sellingCurrency !== baseCurrencyCode && (
                <span className="font-mono text-slate-500 mr-1" dir="ltr">
                  ({formatMoney(sellingForeignMinor, sellingCurrency)})
                </span>
              )}
            </span>
            <span className={profitMinor >= 0 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
              ربح هذه الخدمة: <span className="font-mono" dir="ltr">{formatMoney(profitMinor, baseCurrencyCode)}</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
