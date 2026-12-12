import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LOYALTY_SETTINGS,
  computeBookingBonusPoints,
  computeLoyaltyTier,
  computePaymentLoyaltyPoints,
  doesCustomerPhoneMatch,
  getDefaultPublicAppOrigin,
  getTierMultiplierPercent,
  maskPhoneHint,
  normalizeLoyaltySettings,
} from './loyalty.ts';

test('computeLoyaltyTier calculates Bronze, Silver, Gold, and Platinum progress cleanly', () => {
  const s = normalizeLoyaltySettings(DEFAULT_LOYALTY_SETTINGS);
  const bronze = computeLoyaltyTier(250, s);
  assert.equal(bronze.tier, 'BRONZE');
  assert.equal(bronze.nextTier, 'SILVER');
  assert.equal(bronze.pointsToNextTier, 250);
  assert.equal(bronze.progressPercent, 50);

  const silver = computeLoyaltyTier(1000, s);
  assert.equal(silver.tier, 'SILVER');
  assert.equal(silver.nextTier, 'GOLD');
  assert.equal(silver.pointsToNextTier, 500);
  assert.equal(silver.progressPercent, 50);

  const gold = computeLoyaltyTier(3250, s);
  assert.equal(gold.tier, 'GOLD');
  assert.equal(gold.nextTier, 'PLATINUM');
  assert.equal(gold.pointsToNextTier, 1750);

  const plat = computeLoyaltyTier(6500, s);
  assert.equal(plat.tier, 'PLATINUM');
  assert.equal(plat.nextTier, null);
  assert.equal(plat.progressPercent, 100);
});

test('computePaymentLoyaltyPoints and computeBookingBonusPoints apply tier multipliers accurately', () => {
  assert.equal(computePaymentLoyaltyPoints(10000, 10), 10); // $100 -> 10 pts @ 100%
  assert.equal(computePaymentLoyaltyPoints(25000, 10), 25); // $250 -> 25 pts @ 100%
  assert.equal(computePaymentLoyaltyPoints(9900, 10), 9); // $99 -> floor 9 pts
  assert.equal(computePaymentLoyaltyPoints(0, 10), 0);

  assert.equal(computePaymentLoyaltyPoints(10000, 10, 125), 12); // $100 @ Silver 125% -> floor(12.5) = 12
  assert.equal(computePaymentLoyaltyPoints(10000, 10, 150), 15); // $100 @ Gold 150% -> 15
  assert.equal(computePaymentLoyaltyPoints(10000, 10, 200), 20); // $100 @ Platinum 200% -> 20

  assert.equal(computeBookingBonusPoints(25, 100), 25);
  assert.equal(computeBookingBonusPoints(25, 150), 37);
  assert.equal(computeBookingBonusPoints(25, 200), 50);
  assert.equal(computeBookingBonusPoints(0, 200), 0);
});

test('normalizeLoyaltySettings enforces monotonic tier multipliers and bounded expiry months', () => {
  const normalized = normalizeLoyaltySettings({
    silverMultiplierPercent: 140,
    goldMultiplierPercent: 120, // lower than silver -> clamped up to silver
    platinumMultiplierPercent: 110, // clamped up to gold
    pointsExpiryMonths: 18,
  });
  assert.equal(normalized.silverMultiplierPercent, 140);
  assert.equal(normalized.goldMultiplierPercent, 140);
  assert.equal(normalized.platinumMultiplierPercent, 140);
  assert.equal(normalized.pointsExpiryMonths, 18);

  const defaults = normalizeLoyaltySettings({});
  assert.equal(getTierMultiplierPercent('BRONZE', defaults), 100);
  assert.equal(getTierMultiplierPercent('SILVER', defaults), 125);
  assert.equal(getTierMultiplierPercent('GOLD', defaults), 150);
  assert.equal(getTierMultiplierPercent('PLATINUM', defaults), 200);
});

test('doesCustomerPhoneMatch supports international, local leading zero, and Arabic-Indic numerals while rejecting short suffixes', () => {
  const stored = '+9647701234567';
  assert.equal(doesCustomerPhoneMatch('+9647701234567', stored), true);
  assert.equal(doesCustomerPhoneMatch('00964 770 123 4567', stored), true);
  assert.equal(doesCustomerPhoneMatch('07701234567', stored), true);
  assert.equal(doesCustomerPhoneMatch('٠٧٧٠١٢٣٤٥٦٧', stored), true);
  assert.equal(doesCustomerPhoneMatch('7701234567', stored), true);

  assert.equal(doesCustomerPhoneMatch('4567', stored), false);
  assert.equal(doesCustomerPhoneMatch('07709999999', stored), false);
  assert.equal(doesCustomerPhoneMatch('', stored), false);
});

test('maskPhoneHint masks all but last 4 digits', () => {
  assert.equal(maskPhoneHint('+966501234567'), '•••••4567');
  assert.equal(maskPhoneHint(null), 'غير مسجّل');
});

test('getDefaultPublicAppOrigin maps ais-dev preview URLs to ais-pre shared URLs cleanly', () => {
  assert.equal(
    getDefaultPublicAppOrigin('https://ais-dev-abc123.europe-west3.run.app/'),
    'https://ais-pre-abc123.europe-west3.run.app'
  );
  assert.equal(
    getDefaultPublicAppOrigin('https://app.myagency.com/'),
    'https://app.myagency.com'
  );
});
