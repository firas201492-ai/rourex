import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PRINT_DESIGN,
  PRINT_ACCENT_PALETTES,
  PRINT_TEMPLATE_LIST,
  RECOMMENDED_DOCUMENT_STRUCTURES,
  getPrintSheetMetrics,
  getPrintStructureStyles,
  isValidImageDataUrl,
  normalizePrintDesign,
  resolveEffectivePrintDesign,
} from './printDesign';

test('normalizePrintDesign returns defaults when input is missing or malformed', () => {
  const fromNull = normalizePrintDesign(null);
  assert.deepEqual(fromNull, DEFAULT_PRINT_DESIGN);

  const fromInvalid = normalizePrintDesign({
    templateStyle: 'neon-invalid',
    accentColor: 'purple',
    logoPosition: 'bottom',
    logoSize: 'xl',
    paperSize: 'LETTER',
    marginSize: 'huge',
    fontScale: 'xxl',
    showLogo: 'yes',
    showWatermark: true,
    headerTitleAr: '   مؤسسة السفر الذهبية   ',
    documentStructures: {
      invoice: 'executive_frame',
      booking_voucher: 'invalid-style',
      report: 'minimal_editorial',
    },
    invoiceMetaLayout: 'inline',
    voucherLayout: 'timeline',
    reportDensity: 'compact',
  });

  assert.equal(fromInvalid.templateStyle, 'classic');
  assert.equal(fromInvalid.documentStructures.invoice, 'executive_frame');
  assert.equal(fromInvalid.documentStructures.booking_voucher, 'inherit');
  assert.equal(fromInvalid.documentStructures.report, 'minimal_editorial');
  assert.equal(fromInvalid.documentStructures.receipt_voucher, 'inherit');
  assert.equal(fromInvalid.invoiceMetaLayout, 'inline');
  assert.equal(fromInvalid.voucherLayout, 'timeline');
  assert.equal(fromInvalid.reportDensity, 'compact');
  assert.equal(fromInvalid.accentColor, 'royal');
  assert.equal(fromInvalid.logoPosition, 'right');
  assert.equal(fromInvalid.logoSize, 'md');
  assert.equal(fromInvalid.paperSize, 'A4');
  assert.equal(fromInvalid.marginSize, 'normal');
  assert.equal(fromInvalid.fontScale, 'md');
  assert.equal(fromInvalid.showLogo, true);
  assert.equal(fromInvalid.showWatermark, true);
  assert.equal(fromInvalid.headerTitleAr, 'مؤسسة السفر الذهبية');
});

test('normalizePrintDesign supports more than 5 templates and resolves per-document structures', () => {
  assert.ok(PRINT_TEMPLATE_LIST.length >= 7);

  const settings = {
    printDesign: normalizePrintDesign({
      templateStyle: 'classic',
      documentStructures: {
        invoice: 'executive_frame',
        booking_voucher: 'airline_ticket',
        report: 'minimal_editorial',
        receipt_voucher: 'split_banner',
      },
    }),
  };

  assert.equal(resolveEffectivePrintDesign(settings).templateStyle, 'classic');
  assert.equal(resolveEffectivePrintDesign(settings, 'invoice').templateStyle, 'executive_frame');
  assert.equal(resolveEffectivePrintDesign(settings, 'booking_voucher').templateStyle, 'airline_ticket');
  assert.equal(resolveEffectivePrintDesign(settings, 'report').templateStyle, 'minimal_editorial');
  assert.equal(resolveEffectivePrintDesign(settings, 'receipt_voucher').templateStyle, 'split_banner');

  const execStyles = getPrintStructureStyles(resolveEffectivePrintDesign(settings, 'invoice'));
  assert.ok(execStyles.frameInlineStyle?.borderColor);
  assert.equal(RECOMMENDED_DOCUMENT_STRUCTURES.booking_voucher, 'airline_ticket');
});

test('normalizePrintDesign trims long labels and falls back for empty signature labels', () => {
  const normalized = normalizePrintDesign({
    templateStyle: 'modern',
    accentColor: 'emerald',
    logoPosition: 'center',
    logoSize: 'lg',
    signatureRightLabel: '   ',
    signatureLeftLabel: 'مدير الحسابات',
  });

  assert.equal(normalized.templateStyle, 'modern');
  assert.equal(normalized.accentColor, 'emerald');
  assert.equal(normalized.logoPosition, 'center');
  assert.equal(normalized.logoSize, 'lg');
  assert.equal(normalized.signatureRightLabel, DEFAULT_PRINT_DESIGN.signatureRightLabel);
  assert.equal(normalized.signatureLeftLabel, 'مدير الحسابات');
  assert.ok(PRINT_ACCENT_PALETTES[normalized.accentColor].primaryHex.startsWith('#'));
});

test('isValidImageDataUrl validates allowed base64 images and rejects oversized or invalid URLs', () => {
  assert.equal(isValidImageDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isValidImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), true);
  assert.equal(isValidImageDataUrl('data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(isValidImageDataUrl('https://example.com/stamp.png'), false);
  assert.equal(isValidImageDataUrl('data:image/png;base64,' + 'A'.repeat(760_000)), false);
});

test('resolveEffectivePrintDesign and getPrintSheetMetrics handle thermal 80mm and A4 margins', () => {
  const thermal = resolveEffectivePrintDesign({
    printPaperSize: 'THERMAL_80',
    showQrOnVoucher: false,
    printDesign: { ...DEFAULT_PRINT_DESIGN, paperSize: 'THERMAL_80', showQrCode: false, marginSize: 'wide' },
  });
  const thermalMetrics = getPrintSheetMetrics(thermal);
  assert.equal(thermal.paperSize, 'THERMAL_80');
  assert.equal(thermal.showQrCode, false);
  assert.equal(thermalMetrics.maxWidthCss, '320px');

  const wideA4 = getPrintSheetMetrics({ ...DEFAULT_PRINT_DESIGN, marginSize: 'wide', fontScale: 'lg' });
  assert.equal(wideA4.maxWidthCss, '794px');
  assert.equal(wideA4.paddingPx, 36);
  assert.equal(wideA4.fontSizePx, 15);
});
