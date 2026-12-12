import type { PrintPaperSize } from './types';

export type PrintTemplateStyle =
  | 'classic'
  | 'modern'
  | 'executive_frame'
  | 'split_banner'
  | 'airline_ticket'
  | 'minimal_editorial'
  | 'compact';

export type PrintDocumentType = 'invoice' | 'booking_voucher' | 'report' | 'receipt_voucher';
export type PrintDocumentStructureChoice = PrintTemplateStyle | 'inherit';

export type PrintInvoiceMetaLayout = 'grid' | 'stacked' | 'inline';
export type PrintVoucherItemsLayout = 'cards' | 'timeline' | 'compact_table';
export type PrintReportDensity = 'comfortable' | 'compact';

export type PrintAccentColor = 'royal' | 'navy' | 'teal' | 'emerald' | 'amber' | 'slate';
export type PrintLogoPosition = 'right' | 'center' | 'left';
export type PrintLogoSize = 'sm' | 'md' | 'lg';
export type PrintMarginSize = 'narrow' | 'normal' | 'wide';
export type PrintFontScale = 'sm' | 'md' | 'lg';

export type PrintDocumentStructuresMap = Record<PrintDocumentType, PrintDocumentStructureChoice>;

export interface PrintDesignConfig {
  templateStyle: PrintTemplateStyle;
  documentStructures: PrintDocumentStructuresMap;
  invoiceMetaLayout: PrintInvoiceMetaLayout;
  invoiceShowUnitTaxColumn: boolean;
  voucherLayout: PrintVoucherItemsLayout;
  reportDensity: PrintReportDensity;
  reportShowScopeBanner: boolean;
  receiptShowAmountWordsBox: boolean;
  accentColor: PrintAccentColor;
  logoPosition: PrintLogoPosition;
  logoSize: PrintLogoSize;
  paperSize: PrintPaperSize;
  marginSize: PrintMarginSize;
  fontScale: PrintFontScale;
  headerTitleAr: string;
  watermarkText: string;
  showLogo: boolean;
  showCompanyContact: boolean;
  showTaxAndLicense: boolean;
  showQrCode: boolean;
  showPassengersTable: boolean;
  showFinancialSummary: boolean;
  showWatermark: boolean;
  showSignatures: boolean;
  signatureRightLabel: string;
  signatureLeftLabel: string;
}

export const DEFAULT_DOCUMENT_STRUCTURES: PrintDocumentStructuresMap = {
  invoice: 'inherit',
  booking_voucher: 'inherit',
  report: 'inherit',
  receipt_voucher: 'inherit',
};

export const RECOMMENDED_DOCUMENT_STRUCTURES: Record<PrintDocumentType, PrintTemplateStyle> = {
  invoice: 'executive_frame',
  booking_voucher: 'airline_ticket',
  report: 'minimal_editorial',
  receipt_voucher: 'split_banner',
};

export const DEFAULT_PRINT_DESIGN: PrintDesignConfig = {
  templateStyle: 'classic',
  documentStructures: { ...DEFAULT_DOCUMENT_STRUCTURES },
  invoiceMetaLayout: 'grid',
  invoiceShowUnitTaxColumn: true,
  voucherLayout: 'cards',
  reportDensity: 'comfortable',
  reportShowScopeBanner: true,
  receiptShowAmountWordsBox: true,
  accentColor: 'royal',
  logoPosition: 'right',
  logoSize: 'md',
  paperSize: 'A4',
  marginSize: 'normal',
  fontScale: 'md',
  headerTitleAr: '',
  watermarkText: '',
  showLogo: true,
  showCompanyContact: true,
  showTaxAndLicense: true,
  showQrCode: true,
  showPassengersTable: true,
  showFinancialSummary: true,
  showWatermark: false,
  showSignatures: true,
  signatureRightLabel: 'المحاسب / مسؤول الحجوزات',
  signatureLeftLabel: 'توقيع العميل / المستلم',
};

export interface PrintAccentPalette {
  label: string;
  primaryHex: string;
  softBgHex: string;
  borderHex: string;
  badgeTextHex: string;
  tableHeaderBgHex: string;
}

export const PRINT_ACCENT_PALETTES: Record<PrintAccentColor, PrintAccentPalette> = {
  royal: {
    label: 'أزرق ملكي رسمي',
    primaryHex: '#1d4ed8',
    softBgHex: '#eff6ff',
    borderHex: '#bfdbfe',
    badgeTextHex: '#1e40af',
    tableHeaderBgHex: '#eff6ff',
  },
  navy: {
    label: 'كحلي مؤسسي',
    primaryHex: '#1e293b',
    softBgHex: '#f1f5f9',
    borderHex: '#cbd5e1',
    badgeTextHex: '#0f172a',
    tableHeaderBgHex: '#f1f5f9',
  },
  teal: {
    label: 'تركوازي كلاسيكي',
    primaryHex: '#0f766e',
    softBgHex: '#f0fdfa',
    borderHex: '#99f6e4',
    badgeTextHex: '#115e59',
    tableHeaderBgHex: '#f0fdfa',
  },
  emerald: {
    label: 'أخضر زمردي',
    primaryHex: '#047857',
    softBgHex: '#ecfdf5',
    borderHex: '#a7f3d0',
    badgeTextHex: '#065f46',
    tableHeaderBgHex: '#ecfdf5',
  },
  amber: {
    label: 'ذهبي دافئ',
    primaryHex: '#b45309',
    softBgHex: '#fffbeb',
    borderHex: '#fde68a',
    badgeTextHex: '#92400e',
    tableHeaderBgHex: '#fffbeb',
  },
  slate: {
    label: 'رمادي محايد',
    primaryHex: '#334155',
    softBgHex: '#f8fafc',
    borderHex: '#cbd5e1',
    badgeTextHex: '#1e293b',
    tableHeaderBgHex: '#f8fafc',
  },
};

export interface PrintTemplateMeta {
  label: string;
  description: string;
  bestFor: string;
}

export const PRINT_TEMPLATE_META: Record<PrintTemplateStyle, PrintTemplateMeta> = {
  classic: {
    label: 'رسمي كلاسيكي',
    description: 'ترويسة متوازنة بخط سفلي بارز وجداول مؤطرة واضحة',
    bestFor: 'مناسب لكافة المستندات الرسمية والفواتير',
  },
  modern: {
    label: 'عصري ببطاقات ملوّنة',
    description: 'شريط علوي بلون الهوية مع بطاقات مستديرة ملوّنة للترويسة والملخص',
    bestFor: 'مثالي للفواتير الحديثة وسندات القبض',
  },
  executive_frame: {
    label: 'إطار تنفيذي مزدوج',
    description: 'برواز داخلي مزدوج وترويسة مهيبة متمركزة مع مربعات توثيق رسمية',
    bestFor: 'مثالي للفواتير الضريبية والاعتمادات الرسمية',
  },
  split_banner: {
    label: 'شريط هوية عريض (Full Banner)',
    description: 'ترويسة بعرض الورقة بلون الشركة الداكن وشعار أبيض بارز',
    bestFor: 'ممتاز لسندات القبض والصرف وعروض الشركات',
  },
  airline_ticket: {
    label: 'تخطيط تذكرة وخط سير (Boarding)',
    description: 'فواصل مقطّعة وشريط PNR بارز وتقسيم واضح لمحطات الرحلة والمسافرين',
    bestFor: 'مصمم خصيصاً لقسائم الحجز وبرامج السفر',
  },
  minimal_editorial: {
    label: 'تحليلي مؤسسي هادئ',
    description: 'خطوط فصل دقيقة دون تظليل مزدحم لتركيز القراءة على الأرقام والأعمدة',
    bestFor: 'الأنسب للتقارير المالية وميزان المراجعة وكشوف الحساب',
  },
  compact: {
    label: 'مكثّف اقتصادي',
    description: 'مسافات مضغوطة وترويسة مدمجة تستوعب أكبر بيانات في صفحة واحدة أو 80mm',
    bestFor: 'مناسب للإيصالات السريعة والطابعات الحرارية',
  },
};

export const PRINT_TEMPLATE_LIST: PrintTemplateStyle[] = [
  'classic',
  'modern',
  'executive_frame',
  'split_banner',
  'airline_ticket',
  'minimal_editorial',
  'compact',
];

export interface PrintDocumentTypeMeta {
  label: string;
  shortLabel: string;
  description: string;
  recommendedTemplate: PrintTemplateStyle;
}

export const PRINT_DOCUMENT_TYPE_META: Record<PrintDocumentType, PrintDocumentTypeMeta> = {
  invoice: {
    label: 'الفواتير الضريبية والمبيعات',
    shortLabel: 'الفواتير',
    description: 'يركز على الرقم الضريبي ورمز ZATCA QR ووضوح جدول البنود والضريبة والإجمالي.',
    recommendedTemplate: 'executive_frame',
  },
  booking_voucher: {
    label: 'قسائم الحجز وبرامج الرحلات',
    shortLabel: 'قسائم الرحلات',
    description: 'يُبرز رقم الحجز PNR وخط سير الرحلة وجدول المسافرين مع إخفاء التكلفة الداخلية.',
    recommendedTemplate: 'airline_ticket',
  },
  report: {
    label: 'التقارير المالية وكشوف الحساب',
    shortLabel: 'التقارير المالية',
    description: 'يوفر قراءة مريحة للجداول المحاسبية الطويلة ونطاق الفترة والتوقيعات الإدارية.',
    recommendedTemplate: 'minimal_editorial',
  },
  receipt_voucher: {
    label: 'سندات القبض والصرف',
    shortLabel: 'السندات المالية',
    description: 'يُبرز قيمة السند وحساب الإيداع/الدفع واسم الطرف وخانات الاستلام والاعتماد.',
    recommendedTemplate: 'split_banner',
  },
};

const VALID_TEMPLATES: PrintTemplateStyle[] = [...PRINT_TEMPLATE_LIST];
const VALID_DOC_TYPES: PrintDocumentType[] = ['invoice', 'booking_voucher', 'report', 'receipt_voucher'];
const VALID_INVOICE_META_LAYOUTS: PrintInvoiceMetaLayout[] = ['grid', 'stacked', 'inline'];
const VALID_VOUCHER_LAYOUTS: PrintVoucherItemsLayout[] = ['cards', 'timeline', 'compact_table'];
const VALID_REPORT_DENSITIES: PrintReportDensity[] = ['comfortable', 'compact'];
const VALID_ACCENTS: PrintAccentColor[] = ['royal', 'navy', 'teal', 'emerald', 'amber', 'slate'];
const VALID_LOGO_POSITIONS: PrintLogoPosition[] = ['right', 'center', 'left'];
const VALID_LOGO_SIZES: PrintLogoSize[] = ['sm', 'md', 'lg'];
const VALID_PAPER_SIZES: PrintPaperSize[] = ['A4', 'THERMAL_80'];
const VALID_MARGINS: PrintMarginSize[] = ['narrow', 'normal', 'wide'];
const VALID_FONT_SCALES: PrintFontScale[] = ['sm', 'md', 'lg'];

function normalizeDocumentStructures(
  rawStructures: unknown,
  fallback: PrintDocumentStructuresMap
): PrintDocumentStructuresMap {
  const result: PrintDocumentStructuresMap = { ...fallback };
  if (!rawStructures || typeof rawStructures !== 'object') {
    return result;
  }
  const src = rawStructures as Record<string, unknown>;
  for (const docType of VALID_DOC_TYPES) {
    const candidate = src[docType];
    if (candidate === 'inherit' || VALID_TEMPLATES.includes(candidate as PrintTemplateStyle)) {
      result[docType] = candidate as PrintDocumentStructureChoice;
    }
  }
  return result;
}

export function normalizePrintDesign(
  raw: unknown,
  fallback: PrintDesignConfig = DEFAULT_PRINT_DESIGN
): PrintDesignConfig {
  const base = fallback || DEFAULT_PRINT_DESIGN;
  if (!raw || typeof raw !== 'object') {
    return {
      ...base,
      documentStructures: { ...base.documentStructures },
    };
  }
  const obj = raw as Record<string, unknown>;

  const cleanStr = (val: unknown, maxLen: number, prev: string): string => {
    if (typeof val !== 'string') return prev;
    return val.trim().slice(0, maxLen);
  };

  return {
    templateStyle: VALID_TEMPLATES.includes(obj.templateStyle as PrintTemplateStyle)
      ? (obj.templateStyle as PrintTemplateStyle)
      : base.templateStyle,
    documentStructures: normalizeDocumentStructures(
      obj.documentStructures,
      base.documentStructures || DEFAULT_DOCUMENT_STRUCTURES
    ),
    invoiceMetaLayout: VALID_INVOICE_META_LAYOUTS.includes(obj.invoiceMetaLayout as PrintInvoiceMetaLayout)
      ? (obj.invoiceMetaLayout as PrintInvoiceMetaLayout)
      : base.invoiceMetaLayout,
    invoiceShowUnitTaxColumn:
      typeof obj.invoiceShowUnitTaxColumn === 'boolean'
        ? obj.invoiceShowUnitTaxColumn
        : base.invoiceShowUnitTaxColumn,
    voucherLayout: VALID_VOUCHER_LAYOUTS.includes(obj.voucherLayout as PrintVoucherItemsLayout)
      ? (obj.voucherLayout as PrintVoucherItemsLayout)
      : base.voucherLayout,
    reportDensity: VALID_REPORT_DENSITIES.includes(obj.reportDensity as PrintReportDensity)
      ? (obj.reportDensity as PrintReportDensity)
      : base.reportDensity,
    reportShowScopeBanner:
      typeof obj.reportShowScopeBanner === 'boolean'
        ? obj.reportShowScopeBanner
        : base.reportShowScopeBanner,
    receiptShowAmountWordsBox:
      typeof obj.receiptShowAmountWordsBox === 'boolean'
        ? obj.receiptShowAmountWordsBox
        : base.receiptShowAmountWordsBox,
    accentColor: VALID_ACCENTS.includes(obj.accentColor as PrintAccentColor)
      ? (obj.accentColor as PrintAccentColor)
      : base.accentColor,
    logoPosition: VALID_LOGO_POSITIONS.includes(obj.logoPosition as PrintLogoPosition)
      ? (obj.logoPosition as PrintLogoPosition)
      : base.logoPosition,
    logoSize: VALID_LOGO_SIZES.includes(obj.logoSize as PrintLogoSize)
      ? (obj.logoSize as PrintLogoSize)
      : base.logoSize,
    paperSize: VALID_PAPER_SIZES.includes(obj.paperSize as PrintPaperSize)
      ? (obj.paperSize as PrintPaperSize)
      : base.paperSize,
    marginSize: VALID_MARGINS.includes(obj.marginSize as PrintMarginSize)
      ? (obj.marginSize as PrintMarginSize)
      : base.marginSize,
    fontScale: VALID_FONT_SCALES.includes(obj.fontScale as PrintFontScale)
      ? (obj.fontScale as PrintFontScale)
      : base.fontScale,
    headerTitleAr: cleanStr(obj.headerTitleAr, 80, base.headerTitleAr),
    watermarkText: cleanStr(obj.watermarkText, 60, base.watermarkText),
    showLogo: typeof obj.showLogo === 'boolean' ? obj.showLogo : base.showLogo,
    showCompanyContact:
      typeof obj.showCompanyContact === 'boolean' ? obj.showCompanyContact : base.showCompanyContact,
    showTaxAndLicense:
      typeof obj.showTaxAndLicense === 'boolean' ? obj.showTaxAndLicense : base.showTaxAndLicense,
    showQrCode: typeof obj.showQrCode === 'boolean' ? obj.showQrCode : base.showQrCode,
    showPassengersTable:
      typeof obj.showPassengersTable === 'boolean' ? obj.showPassengersTable : base.showPassengersTable,
    showFinancialSummary:
      typeof obj.showFinancialSummary === 'boolean' ? obj.showFinancialSummary : base.showFinancialSummary,
    showWatermark: typeof obj.showWatermark === 'boolean' ? obj.showWatermark : base.showWatermark,
    showSignatures: typeof obj.showSignatures === 'boolean' ? obj.showSignatures : base.showSignatures,
    signatureRightLabel:
      cleanStr(obj.signatureRightLabel, 60, base.signatureRightLabel) || DEFAULT_PRINT_DESIGN.signatureRightLabel,
    signatureLeftLabel:
      cleanStr(obj.signatureLeftLabel, 60, base.signatureLeftLabel) || DEFAULT_PRINT_DESIGN.signatureLeftLabel,
  };
}

export function isValidImageDataUrl(value: string): boolean {
  const clean = value.trim();
  if (!clean || clean.length > 750_000) return false;
  return /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(clean);
}

export function resolveEffectivePrintDesign(
  settings?: {
    printDesign?: PrintDesignConfig;
    printPaperSize?: PrintPaperSize;
    showQrOnVoucher?: boolean;
  } | null,
  documentType?: PrintDocumentType
): PrintDesignConfig {
  const normalized = normalizePrintDesign(settings?.printDesign, DEFAULT_PRINT_DESIGN);
  const specificTemplate =
    documentType && normalized.documentStructures[documentType] !== 'inherit'
      ? normalized.documentStructures[documentType]
      : normalized.templateStyle;

  return {
    ...normalized,
    templateStyle: specificTemplate,
    paperSize:
      settings?.printPaperSize === 'THERMAL_80' || settings?.printDesign?.paperSize === 'THERMAL_80'
        ? 'THERMAL_80'
        : normalized.paperSize,
    showQrCode:
      settings?.printDesign?.showQrCode !== undefined
        ? normalized.showQrCode
        : settings?.showQrOnVoucher !== false,
  };
}

export function getPrintSheetMetrics(design: PrintDesignConfig): {
  paddingPx: number;
  fontSizePx: number;
  maxWidthCss: string;
} {
  const paddingMap: Record<PrintMarginSize, number> = {
    narrow: 16,
    normal: 24,
    wide: 36,
  };
  const fontMap: Record<PrintFontScale, number> = {
    sm: 12,
    md: 13.5,
    lg: 15,
  };
  const basePadding = design.templateStyle === 'compact' ? Math.max(14, paddingMap[design.marginSize] - 6) : paddingMap[design.marginSize];
  const baseFont = design.templateStyle === 'compact' ? Math.max(11.5, fontMap[design.fontScale] - 1) : fontMap[design.fontScale];
  return {
    paddingPx: design.paperSize === 'THERMAL_80' ? 14 : basePadding,
    fontSizePx: design.paperSize === 'THERMAL_80' ? 11.5 : baseFont,
    maxWidthCss: design.paperSize === 'THERMAL_80' ? '320px' : '794px',
  };
}

export interface PrintStructureStyles {
  frameClass: string;
  frameInlineStyle?: { borderColor?: string };
  infoCardClass: string;
  tableBorderClass: string;
  cellPaddingClass: string;
}

export function getPrintStructureStyles(design: PrintDesignConfig): PrintStructureStyles {
  const palette = PRINT_ACCENT_PALETTES[design.accentColor] || PRINT_ACCENT_PALETTES.royal;

  switch (design.templateStyle) {
    case 'executive_frame':
      return {
        frameClass: 'border-2 ring-1 ring-inset ring-slate-300/80',
        frameInlineStyle: { borderColor: palette.primaryHex },
        infoCardClass: 'bg-slate-50 border-2 border-slate-300 rounded-md',
        tableBorderClass: 'border-2 border-slate-300',
        cellPaddingClass: 'p-2.5',
      };
    case 'split_banner':
      return {
        frameClass: 'border border-slate-200',
        infoCardClass: 'bg-slate-50 border border-slate-200 rounded-xl',
        tableBorderClass: 'border border-slate-200 rounded-lg overflow-hidden',
        cellPaddingClass: 'p-2.5',
      };
    case 'airline_ticket':
      return {
        frameClass: 'border-2 border-dashed',
        frameInlineStyle: { borderColor: palette.primaryHex },
        infoCardClass: 'bg-slate-50 border border-dashed border-slate-300 rounded-lg',
        tableBorderClass: 'border border-dashed border-slate-300',
        cellPaddingClass: 'p-2',
      };
    case 'minimal_editorial':
      return {
        frameClass: 'border border-slate-200',
        infoCardClass: 'bg-white border-y border-slate-200 rounded-none',
        tableBorderClass: 'border-y border-slate-300',
        cellPaddingClass: 'py-2.5 px-2',
      };
    case 'modern':
      return {
        frameClass: 'border border-slate-200',
        infoCardClass: 'bg-slate-50 border border-slate-200 rounded-xl',
        tableBorderClass: 'border border-slate-200',
        cellPaddingClass: 'p-2.5',
      };
    case 'compact':
      return {
        frameClass: 'border border-slate-300',
        infoCardClass: 'bg-slate-50 border border-slate-200 rounded-md',
        tableBorderClass: 'border border-slate-300',
        cellPaddingClass: 'px-2 py-1.5',
      };
    case 'classic':
    default:
      return {
        frameClass: 'border border-slate-200',
        infoCardClass: 'bg-slate-50 border border-slate-200 rounded-lg',
        tableBorderClass: 'border border-slate-200',
        cellPaddingClass: 'p-2.5',
      };
  }
}
