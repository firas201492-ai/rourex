import type { LoyaltySettings, LoyaltyTier, LoyaltyTierInfo } from './types';

export const DEFAULT_LOYALTY_SETTINGS: LoyaltySettings = {
  enabled: true,
  programName: 'برنامج ولاء المسافرين',
  pointsPer100Currency: 10,
  bonusPointsPerBooking: 25,
  redeemValuePerPointMinor: 10,
  minRedeemPoints: 50,
  silverThreshold: 500,
  goldThreshold: 1500,
  platinumThreshold: 5000,
  silverMultiplierPercent: 125,
  goldMultiplierPercent: 150,
  platinumMultiplierPercent: 200,
  pointsExpiryMonths: 12,
};

export const LOYALTY_TIER_LABELS_AR: Record<LoyaltyTier, string> = {
  BRONZE: 'برونزي',
  SILVER: 'فضي',
  GOLD: 'ذهبي',
  PLATINUM: 'بلاتيني',
};

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function normalizeLoyaltySettings(raw: unknown): LoyaltySettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const silver = clampInt(src.silverThreshold, DEFAULT_LOYALTY_SETTINGS.silverThreshold, 50, 1000000);
  const gold = clampInt(src.goldThreshold, DEFAULT_LOYALTY_SETTINGS.goldThreshold, silver + 50, 5000000);
  const platinum = clampInt(src.platinumThreshold, DEFAULT_LOYALTY_SETTINGS.platinumThreshold, gold + 100, 10000000);

  const silverMult = clampInt(
    src.silverMultiplierPercent,
    DEFAULT_LOYALTY_SETTINGS.silverMultiplierPercent,
    100,
    500
  );
  const goldMult = clampInt(
    src.goldMultiplierPercent,
    DEFAULT_LOYALTY_SETTINGS.goldMultiplierPercent,
    silverMult,
    500
  );
  const platinumMult = clampInt(
    src.platinumMultiplierPercent,
    DEFAULT_LOYALTY_SETTINGS.platinumMultiplierPercent,
    goldMult,
    500
  );

  const rawName = typeof src.programName === 'string' ? src.programName.trim() : '';
  return {
    enabled: src.enabled !== undefined ? Boolean(src.enabled) : DEFAULT_LOYALTY_SETTINGS.enabled,
    programName: rawName ? rawName.slice(0, 60) : DEFAULT_LOYALTY_SETTINGS.programName,
    pointsPer100Currency: clampInt(src.pointsPer100Currency, DEFAULT_LOYALTY_SETTINGS.pointsPer100Currency, 0, 10000),
    bonusPointsPerBooking: clampInt(src.bonusPointsPerBooking, DEFAULT_LOYALTY_SETTINGS.bonusPointsPerBooking, 0, 10000),
    redeemValuePerPointMinor: clampInt(
      src.redeemValuePerPointMinor,
      DEFAULT_LOYALTY_SETTINGS.redeemValuePerPointMinor,
      1,
      100000
    ),
    minRedeemPoints: clampInt(src.minRedeemPoints, DEFAULT_LOYALTY_SETTINGS.minRedeemPoints, 1, 100000),
    silverThreshold: silver,
    goldThreshold: gold,
    platinumThreshold: platinum,
    silverMultiplierPercent: silverMult,
    goldMultiplierPercent: goldMult,
    platinumMultiplierPercent: platinumMult,
    pointsExpiryMonths: clampInt(src.pointsExpiryMonths, DEFAULT_LOYALTY_SETTINGS.pointsExpiryMonths, 0, 120),
  };
}

export function getTierMultiplierPercent(tier: LoyaltyTier, settings: LoyaltySettings): number {
  if (tier === 'PLATINUM') return Math.max(100, settings.platinumMultiplierPercent || 200);
  if (tier === 'GOLD') return Math.max(100, settings.goldMultiplierPercent || 150);
  if (tier === 'SILVER') return Math.max(100, settings.silverMultiplierPercent || 125);
  return 100;
}

export function computeLoyaltyTier(lifetimeEarnedPoints: number, settings: LoyaltySettings): LoyaltyTierInfo {
  const pts = Math.max(0, Math.floor(Number(lifetimeEarnedPoints || 0)));

  if (pts >= settings.platinumThreshold) {
    return {
      tier: 'PLATINUM',
      labelAr: LOYALTY_TIER_LABELS_AR.PLATINUM,
      nextTier: null,
      nextTierLabelAr: null,
      pointsToNextTier: 0,
      progressPercent: 100,
    };
  }

  if (pts >= settings.goldThreshold) {
    const span = Math.max(1, settings.platinumThreshold - settings.goldThreshold);
    return {
      tier: 'GOLD',
      labelAr: LOYALTY_TIER_LABELS_AR.GOLD,
      nextTier: 'PLATINUM',
      nextTierLabelAr: LOYALTY_TIER_LABELS_AR.PLATINUM,
      pointsToNextTier: settings.platinumThreshold - pts,
      progressPercent: Math.min(99, Math.max(0, Math.round(((pts - settings.goldThreshold) / span) * 100))),
    };
  }

  if (pts >= settings.silverThreshold) {
    const span = Math.max(1, settings.goldThreshold - settings.silverThreshold);
    return {
      tier: 'SILVER',
      labelAr: LOYALTY_TIER_LABELS_AR.SILVER,
      nextTier: 'GOLD',
      nextTierLabelAr: LOYALTY_TIER_LABELS_AR.GOLD,
      pointsToNextTier: settings.goldThreshold - pts,
      progressPercent: Math.min(99, Math.max(0, Math.round(((pts - settings.silverThreshold) / span) * 100))),
    };
  }

  const span = Math.max(1, settings.silverThreshold);
  return {
    tier: 'BRONZE',
    labelAr: LOYALTY_TIER_LABELS_AR.BRONZE,
    nextTier: 'SILVER',
    nextTierLabelAr: LOYALTY_TIER_LABELS_AR.SILVER,
    pointsToNextTier: settings.silverThreshold - pts,
    progressPercent: Math.min(99, Math.max(0, Math.round((pts / span) * 100))),
  };
}

export function computePaymentLoyaltyPoints(
  amountMinor: number,
  pointsPer100Currency: number,
  multiplierPercent = 100
): number {
  if (!Number.isFinite(amountMinor) || amountMinor <= 0 || pointsPer100Currency <= 0) return 0;
  const safeMult = Number.isFinite(multiplierPercent) && multiplierPercent > 0 ? multiplierPercent : 100;
  // 100 major units = 10,000 minor units (since MINOR_UNIT_SCALE = 100)
  return Math.floor((amountMinor * pointsPer100Currency * safeMult) / 1000000);
}

export function computeBookingBonusPoints(baseBonus: number, multiplierPercent = 100): number {
  if (!Number.isFinite(baseBonus) || baseBonus <= 0) return 0;
  const safeMult = Number.isFinite(multiplierPercent) && multiplierPercent > 0 ? multiplierPercent : 100;
  return Math.floor((baseBonus * safeMult) / 100);
}

export function normalizeArabicDigits(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

export function extractPhoneDigits(raw: string | null | undefined): string {
  if (!raw) return '';
  const ascii = normalizeArabicDigits(String(raw));
  return ascii.replace(/\D/g, '');
}

export function doesCustomerPhoneMatch(candidateRaw: string | null | undefined, storedPhoneE164: string | null | undefined): boolean {
  const storedDigits = extractPhoneDigits(storedPhoneE164);
  if (storedDigits.length < 7) return false;

  let candDigits = extractPhoneDigits(candidateRaw);
  if (candDigits.startsWith('00')) {
    candDigits = candDigits.slice(2);
  }
  if (candDigits.length < 7) return false;

  if (candDigits === storedDigits) return true;

  const candWithoutLeadingZeros = candDigits.replace(/^0+/, '');
  if (candWithoutLeadingZeros.length >= 8 && storedDigits.endsWith(candWithoutLeadingZeros)) {
    return true;
  }

  return false;
}

export function maskPhoneHint(phoneE164: string | null | undefined): string {
  const digits = extractPhoneDigits(phoneE164);
  if (!digits) return 'غير مسجّل';
  if (digits.length <= 4) return digits;
  return `•••••${digits.slice(-4)}`;
}

export function getDefaultPublicAppOrigin(currentOrigin?: string): string {
  const raw = (
    currentOrigin || (typeof window !== 'undefined' ? window.location.origin : '')
  )
    .trim()
    .replace(/\/+$/, '');
  if (!raw) return '';
  return raw.replace(/^(https?:\/\/)ais-dev-/i, '$1ais-pre-');
}

export const PUBLIC_APP_ORIGIN_STORAGE_KEY = 'hawana_public_app_origin';

export function resolvePublicAppOrigin(): string {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(PUBLIC_APP_ORIGIN_STORAGE_KEY)?.trim();
      if (saved) return saved.replace(/\/+$/, '');
    } catch {
      // ignore storage errors
    }
  }
  return getDefaultPublicAppOrigin();
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for restricted iframe permissions
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}


