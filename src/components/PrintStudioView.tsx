import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Award,
  Building2,
  Check,
  Columns3,
  Eye,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  LayoutTemplate,
  Palette,
  Plane,
  Printer,
  Receipt,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Stamp,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiClient } from '../api/client';
import { formatMoney } from '../core/accounting';
import {
  DEFAULT_PRINT_DESIGN,
  PRINT_ACCENT_PALETTES,
  PRINT_DOCUMENT_TYPE_META,
  PRINT_TEMPLATE_LIST,
  PRINT_TEMPLATE_META,
  RECOMMENDED_DOCUMENT_STRUCTURES,
  getPrintStructureStyles,
  resolveEffectivePrintDesign,
  type PrintAccentColor,
  type PrintDesignConfig,
  type PrintDocumentStructureChoice,
  type PrintDocumentType,
  type PrintFontScale,
  type PrintInvoiceMetaLayout,
  type PrintLogoPosition,
  type PrintLogoSize,
  type PrintMarginSize,
  type PrintReportDensity,
  type PrintTemplateStyle,
  type PrintVoucherItemsLayout,
} from '../core/printDesign';
import type { AppSettings, PrintPaperSize, UserRole } from '../core/types';
import { triggerDocumentPrint } from '../core/printHelper';
import { formatUiDate } from '../core/uiPreferences';
import {
  PrintDocumentFooter,
  PrintDocumentHeader,
  PrintSheetStructureOverlay,
  PrintWatermark,
  getPrintPreviewSheetStyle,
} from './PrintDocumentChrome';

interface PrintStudioViewProps {
  settings: AppSettings;
  userRole: UserRole;
  onRefresh: () => Promise<void>;
}

type StudioSectionTab = 'identity' | 'structures' | 'layout' | 'stamp' | 'elements';
type PreviewDocKind = 'invoice' | 'voucher_travel' | 'report' | 'receipt';
type StructureTarget = 'global' | PrintDocumentType;

const STUDIO_TABS: Array<{ id: StudioSectionTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'identity', label: 'الهوية والترويسة', icon: Building2 },
  { id: 'structures', label: 'هياكل المطبوعات', icon: LayoutGrid },
  { id: 'layout', label: 'الألوان والورق', icon: Palette },
  { id: 'stamp', label: 'الختم والتذييل', icon: Stamp },
  { id: 'elements', label: 'عناصر المستند', icon: Sliders },
];

const PREVIEW_DOCS: Array<{
  id: PreviewDocKind;
  docType: PrintDocumentType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'invoice', docType: 'invoice', label: 'فاتورة ضريبية', icon: FileText },
  { id: 'voucher_travel', docType: 'booking_voucher', label: 'قسيمة رحلة', icon: Plane },
  { id: 'report', docType: 'report', label: 'تقرير مالي', icon: FileSpreadsheet },
  { id: 'receipt', docType: 'receipt_voucher', label: 'سند قبض', icon: Receipt },
];

function previewKindFromDocType(docType: PrintDocumentType): PreviewDocKind {
  if (docType === 'booking_voucher') return 'voucher_travel';
  if (docType === 'report') return 'report';
  if (docType === 'receipt_voucher') return 'receipt';
  return 'invoice';
}

function docTypeFromPreviewKind(kind: PreviewDocKind): PrintDocumentType {
  if (kind === 'voucher_travel') return 'booking_voucher';
  if (kind === 'report') return 'report';
  if (kind === 'receipt') return 'receipt_voucher';
  return 'invoice';
}

function StructureMiniWireframe({
  style,
  primaryHex,
}: {
  style: PrintTemplateStyle;
  primaryHex: string;
}) {
  return (
    <div
      aria-hidden="true"
      className="w-16 h-14 rounded-md bg-white border border-slate-300 p-1.5 flex flex-col justify-between shrink-0 overflow-hidden relative"
    >
      {style === 'executive_frame' && (
        <div
          className="absolute inset-0.5 rounded border pointer-events-none"
          style={{ borderColor: primaryHex }}
        />
      )}
      {style === 'split_banner' && (
        <div className="h-3.5 w-full rounded-sm flex items-center justify-between px-1" style={{ backgroundColor: primaryHex }}>
          <span className="w-2 h-2 rounded-xs bg-white/90" />
          <span className="w-6 h-1 rounded bg-white/80" />
        </div>
      )}
      {style === 'modern' && (
        <>
          <div className="h-1 w-full rounded-xs" style={{ backgroundColor: primaryHex }} />
          <div className="h-2.5 w-full rounded-xs bg-slate-100 border border-slate-200" />
        </>
      )}
      {style === 'classic' && (
        <div className="flex items-center justify-between pb-1 border-b-2" style={{ borderColor: primaryHex }}>
          <span className="w-4 h-1.5 rounded bg-slate-700" />
          <span className="w-3 h-2 rounded-xs bg-slate-200" />
        </div>
      )}
      {style === 'executive_frame' && (
        <div className="flex flex-col items-center gap-0.5 border-b pb-0.5 relative z-10" style={{ borderColor: primaryHex }}>
          <span className="w-6 h-1 rounded bg-slate-800" />
          <span className="w-4 h-1 rounded" style={{ backgroundColor: primaryHex }} />
        </div>
      )}
      {style === 'airline_ticket' && (
        <div className="space-y-0.5 border-b border-dashed pb-1" style={{ borderColor: primaryHex }}>
          <div className="flex justify-between">
            <span className="w-4 h-1 rounded bg-slate-700" />
            <span className="w-3 h-1 rounded" style={{ backgroundColor: primaryHex }} />
          </div>
          <div className="grid grid-cols-3 gap-0.5">
            <span className="h-1.5 rounded-xs bg-slate-200" />
            <span className="h-1.5 rounded-xs bg-slate-200" />
            <span className="h-1.5 rounded-xs bg-slate-200" />
          </div>
        </div>
      )}
      {style === 'minimal_editorial' && (
        <div className="flex items-end justify-between border-b border-slate-300 pb-1">
          <span className="w-5 h-1 rounded bg-slate-700" />
          <span className="w-3 h-0.5 rounded" style={{ backgroundColor: primaryHex }} />
        </div>
      )}
      {style === 'compact' && (
        <div className="flex items-center justify-between border-b border-slate-300 pb-0.5">
          <span className="w-5 h-1 rounded bg-slate-700" />
          <span className="w-3 h-1 rounded bg-slate-400" />
        </div>
      )}

      {/* Body wireframe lines */}
      <div className="space-y-1 relative z-10">
        <div className="h-1 w-full rounded bg-slate-200" />
        <div className="h-1 w-4/5 rounded bg-slate-200" />
        <div
          className={`h-1 w-3/5 rounded ${style === 'airline_ticket' ? 'border-b border-dashed border-slate-400' : ''}`}
          style={{ backgroundColor: style === 'compact' ? '#cbd5e1' : '#e2e8f0' }}
        />
      </div>
    </div>
  );
}

export function PrintStudioView({ settings, userRole, onRefresh }: PrintStudioViewProps) {
  const canEdit = userRole === 'ADMIN';
  const [sectionTab, setSectionTab] = useState<StudioSectionTab>('structures');
  const [previewDoc, setPreviewDoc] = useState<PreviewDocKind>('invoice');
  const [structureTarget, setStructureTarget] = useState<StructureTarget>('invoice');

  // Company identity & print content state
  const [companyName, setCompanyName] = useState(settings.companyName || '');
  const [brandTitle, setBrandTitle] = useState(settings.brandTitle || 'ميزان للسياحة والمحاسبة');
  const [companySlogan, setCompanySlogan] = useState(settings.companySlogan || '');
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(settings.logoDataUrl || null);
  const [stampDataUrl, setStampDataUrl] = useState<string | null>(settings.stampDataUrl || null);
  const [companyPhone, setCompanyPhone] = useState(settings.companyPhone || '');
  const [companyEmail, setCompanyEmail] = useState(settings.companyEmail || '');
  const [companyAddress, setCompanyAddress] = useState(settings.companyAddress || '');
  const [taxNumber, setTaxNumber] = useState(settings.taxNumber || '');
  const [licenseNumber, setLicenseNumber] = useState(settings.licenseNumber || '');
  const [printFooterNote, setPrintFooterNote] = useState(settings.printFooterNote || '');
  const [design, setDesign] = useState<PrintDesignConfig>(() => resolveEffectivePrintDesign(settings));

  const [sampleQrUrl, setSampleQrUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCompanyName(settings.companyName || '');
    setBrandTitle(settings.brandTitle || 'ميزان للسياحة والمحاسبة');
    setCompanySlogan(settings.companySlogan || '');
    setLogoDataUrl(settings.logoDataUrl || null);
    setStampDataUrl(settings.stampDataUrl || null);
    setCompanyPhone(settings.companyPhone || '');
    setCompanyEmail(settings.companyEmail || '');
    setCompanyAddress(settings.companyAddress || '');
    setTaxNumber(settings.taxNumber || '');
    setLicenseNumber(settings.licenseNumber || '');
    setPrintFooterNote(settings.printFooterNote || '');
    setDesign(resolveEffectivePrintDesign(settings));
  }, [settings]);

  useEffect(() => {
    let active = true;
    const payload = `${companyName || 'Travel Agency'} | ${taxNumber || '3100000000'} | ${previewDoc}`;
    QRCode.toDataURL(payload, { width: 96, margin: 1 })
      .then((url) => {
        if (active) setSampleQrUrl(url);
      })
      .catch(() => {
        if (active) setSampleQrUrl(null);
      });
    return () => {
      active = false;
    };
  }, [companyName, taxNumber, previewDoc]);

  const draftSettings = useMemo<AppSettings>(
    () => ({
      ...settings,
      companyName: companyName.trim() || settings.companyName,
      brandTitle: brandTitle.trim() || settings.brandTitle,
      companySlogan: companySlogan.trim(),
      logoDataUrl,
      stampDataUrl,
      companyPhone: companyPhone.trim(),
      companyEmail: companyEmail.trim(),
      companyAddress: companyAddress.trim(),
      taxNumber: taxNumber.trim(),
      licenseNumber: licenseNumber.trim(),
      printFooterNote: printFooterNote.trim(),
      printPaperSize: design.paperSize,
      showQrOnVoucher: design.showQrCode,
      printDesign: design,
    }),
    [
      settings,
      companyName,
      brandTitle,
      companySlogan,
      logoDataUrl,
      stampDataUrl,
      companyPhone,
      companyEmail,
      companyAddress,
      taxNumber,
      licenseNumber,
      printFooterNote,
      design,
    ]
  );

  const activePreviewDocType = docTypeFromPreviewKind(previewDoc);
  const effectivePreviewDesign = useMemo(
    () => resolveEffectivePrintDesign(draftSettings, activePreviewDocType),
    [draftSettings, activePreviewDocType]
  );
  const previewStructure = useMemo(
    () => getPrintStructureStyles(effectivePreviewDesign),
    [effectivePreviewDesign]
  );
  const palette = PRINT_ACCENT_PALETTES[effectivePreviewDesign.accentColor] || PRINT_ACCENT_PALETTES.royal;
  const globalPalette = PRINT_ACCENT_PALETTES[design.accentColor] || PRINT_ACCENT_PALETTES.royal;
  const currency = settings.currencyCode || 'USD';

  function handleUploadImage(
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'logo' | 'stamp'
  ) {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500 * 1024) {
      setError('حجم الصورة يجب ألا يتجاوز 500 كيلوبايت.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        if (target === 'logo') {
          setLogoDataUrl(reader.result);
        } else {
          setStampDataUrl(reader.result);
        }
      }
    };
    reader.readAsDataURL(file);
  }

  function updateDesign<K extends keyof PrintDesignConfig>(key: K, value: PrintDesignConfig[K]) {
    setDesign((prev) => ({ ...prev, [key]: value }));
  }

  function updateDocumentStructure(docType: PrintDocumentType, choice: PrintDocumentStructureChoice) {
    setDesign((prev) => ({
      ...prev,
      documentStructures: {
        ...prev.documentStructures,
        [docType]: choice,
      },
    }));
  }

  function handleSelectStructureTarget(target: StructureTarget) {
    setStructureTarget(target);
    if (target !== 'global') {
      setPreviewDoc(previewKindFromDocType(target));
    }
  }

  function handleSelectPreviewDoc(kind: PreviewDocKind) {
    setPreviewDoc(kind);
    if (structureTarget !== 'global') {
      setStructureTarget(docTypeFromPreviewKind(kind));
    }
  }

  function handleApplyRecommendedPerDoc() {
    setDesign((prev) => ({
      ...prev,
      documentStructures: { ...RECOMMENDED_DOCUMENT_STRUCTURES },
    }));
    setNotice('تم توزيع الهياكل المقترحة لكل مطبوعة حسب احتياجها (اضغط حفظ وتعميم للاعتماد).');
  }

  async function handleSaveStudio() {
    if (!canEdit) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.updateSettings({
        companyName: companyName.trim() || settings.companyName,
        brandTitle: brandTitle.trim() || 'ميزان للسياحة والمحاسبة',
        companySlogan: companySlogan.trim(),
        logoDataUrl,
        stampDataUrl,
        companyPhone: companyPhone.trim(),
        companyEmail: companyEmail.trim(),
        companyAddress: companyAddress.trim(),
        taxNumber: taxNumber.trim(),
        licenseNumber: licenseNumber.trim(),
        printFooterNote: printFooterNote.trim(),
        printPaperSize: design.paperSize,
        showQrOnVoucher: design.showQrCode,
        printDesign: design,
      });
      await onRefresh();
      setNotice('تم حفظ وتعميم هياكل وتصميم المطبوعات على كافة فواتير وقسائم وسندات وتقارير النظام.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ تصميم المطبوعات');
    } finally {
      setSaving(false);
    }
  }

  function handleResetDesignDefaults() {
    setDesign({
      ...DEFAULT_PRINT_DESIGN,
      documentStructures: { ...DEFAULT_PRINT_DESIGN.documentStructures },
    });
    setNotice('تمت إعادة هياكل وتصميم المطبوعات إلى الوضع القياسي (اضغط حفظ للاعتماد).');
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  const activeStructureChoice: PrintDocumentStructureChoice =
    structureTarget === 'global' ? design.templateStyle : design.documentStructures[structureTarget];

  const effectiveStructureForTarget: PrintTemplateStyle =
    structureTarget === 'global'
      ? design.templateStyle
      : design.documentStructures[structureTarget] === 'inherit'
        ? design.templateStyle
        : (design.documentStructures[structureTarget] as PrintTemplateStyle);

  const docSpecificBodyTarget: PrintDocumentType =
    structureTarget === 'global' ? activePreviewDocType : structureTarget;

  return (
    <div className="space-y-5">
      {/* Studio Top Bar */}
      <div className="erp-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="flex items-start gap-3 min-w-0">
          <div className="p-2.5 rounded-xl bg-teal-700 text-white shrink-0">
            <LayoutTemplate className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold text-slate-900">استوديو تصميم وهياكل المطبوعات</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              تخصيص الشعار والألوان والختم، واختيار هيكل تصميم مستقل لكل مطبوعة من بين 7 هياكل احترافية
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
          <button
            type="button"
            onClick={() =>
              triggerDocumentPrint({
                title: `معاينة تصميم الطباعة (${previewDoc})`,
                fileName: `print-preview-${previewDoc}`,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة تجريبية</span>
          </button>

          {canEdit && (
            <>
              <button
                type="button"
                onClick={handleResetDesignDefaults}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة للافتراضي</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveStudio}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'جاري الحفظ...' : 'حفظ وتعميم التصميم'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {!canEdit && (
        <div className="no-print text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
          يمكنك معاينة هياكل وقوالب المطبوعات وتجربة الطباعة، بينما يتطلب حفظ التعديلات وتعميمها صلاحية «مدير عام».
        </div>
      )}

      {notice && (
        <div className="no-print flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3">
          <Award className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div role="alert" className="no-print text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Controls Column */}
        <div className="xl:col-span-5 erp-card p-4 sm:p-5 space-y-5 no-print">
          {/* Sub-section Tabs */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
            {STUDIO_TABS.map((t) => {
              const Icon = t.icon;
              const active = sectionTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSectionTab(t.id)}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </div>

          {sectionTab === 'structures' && (
            <div className="space-y-4">
              {/* Target Document Selector */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">اختر المطبوعة المراد تخصيص هيكلها:</span>
                  <button
                    type="button"
                    onClick={handleApplyRecommendedPerDoc}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>توزيع هياكل مقترحة لكل مطبوعة</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSelectStructureTarget('global')}
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                      structureTarget === 'global'
                        ? 'border-teal-700 bg-teal-50/70 text-slate-900'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">الافتراضي العام</span>
                    <span className="text-[10px] text-slate-500 truncate">
                      {PRINT_TEMPLATE_META[design.templateStyle].label.split(' ')[0]}
                    </span>
                  </button>

                  {(['invoice', 'booking_voucher', 'report', 'receipt_voucher'] as PrintDocumentType[]).map(
                    (docType) => {
                      const active = structureTarget === docType;
                      const choice = design.documentStructures[docType];
                      const meta = PRINT_DOCUMENT_TYPE_META[docType];
                      const resolvedName =
                        choice === 'inherit'
                          ? 'افتراضي'
                          : PRINT_TEMPLATE_META[choice].label.split(' ')[0];
                      return (
                        <button
                          key={docType}
                          type="button"
                          onClick={() => handleSelectStructureTarget(docType)}
                          className={`flex items-center justify-between gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                            active
                              ? 'border-teal-700 bg-teal-50/70 text-slate-900'
                              : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="truncate">{meta.shortLabel}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded ${
                              choice === 'inherit' ? 'text-slate-500 bg-slate-100' : 'text-teal-800 bg-teal-50'
                            }`}
                          >
                            {resolvedName}
                          </span>
                        </button>
                      );
                    }
                  )}
                </div>

                {structureTarget !== 'global' && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-center justify-between gap-2">
                    <span>{PRINT_DOCUMENT_TYPE_META[structureTarget].description}</span>
                    {design.documentStructures[structureTarget] !== 'inherit' && (
                      <button
                        type="button"
                        onClick={() => updateDocumentStructure(structureTarget, 'inherit')}
                        className="text-[11px] font-semibold text-teal-700 hover:underline shrink-0 cursor-pointer"
                      >
                        تتبع الافتراضي
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* 7 Structural Presets with Visual Wireframes */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700">
                    اختر الهيكل الهندسي ({PRINT_TEMPLATE_LIST.length} هياكل متوفرة):
                  </span>
                  {structureTarget !== 'global' && activeStructureChoice === 'inherit' && (
                    <span className="text-[11px] text-slate-500">موروث من الافتراضي العام</span>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2 max-h-[380px] overflow-y-auto pl-1">
                  {PRINT_TEMPLATE_LIST.map((style) => {
                    const meta = PRINT_TEMPLATE_META[style];
                    const isExplicitlySelected =
                      structureTarget === 'global'
                        ? design.templateStyle === style
                        : design.documentStructures[structureTarget] === style;
                    const isEffective = effectiveStructureForTarget === style;
                    const isRecommendedForTarget =
                      structureTarget !== 'global' &&
                      PRINT_DOCUMENT_TYPE_META[structureTarget].recommendedTemplate === style;

                    return (
                      <button
                        key={style}
                        type="button"
                        onClick={() => {
                          if (structureTarget === 'global') {
                            updateDesign('templateStyle', style);
                          } else {
                            updateDocumentStructure(structureTarget, style);
                          }
                        }}
                        className={`p-2.5 rounded-xl border text-right transition-colors cursor-pointer flex items-center gap-3 ${
                          isExplicitlySelected
                            ? 'border-teal-700 bg-teal-50/70'
                            : isEffective
                              ? 'border-teal-500/50 bg-slate-50'
                              : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <StructureMiniWireframe style={style} primaryHex={globalPalette.primaryHex} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="text-xs font-bold text-slate-900">{meta.label}</span>
                              {isRecommendedForTarget && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  مقترح لهذه المطبوعة
                                </span>
                              )}
                            </div>
                            {isExplicitlySelected && <Check className="w-3.5 h-3.5 text-teal-700 shrink-0" />}
                          </div>
                          <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">{meta.description}</div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{meta.bestFor}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tailored Document-Specific Layout Controls */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Columns3 className="w-3.5 h-3.5 text-teal-700" />
                  <span>خيارات التخطيط الخاصة بـ ({PRINT_DOCUMENT_TYPE_META[docSpecificBodyTarget].shortLabel}):</span>
                </div>

                {docSpecificBodyTarget === 'invoice' && (
                  <div className="space-y-2.5">
                    <div>
                      <label htmlFor="ps-inv-meta" className="block text-[11px] font-medium text-slate-600 mb-1">
                        تنسيق مربع بيانات العميل والسداد
                      </label>
                      <select
                        id="ps-inv-meta"
                        value={design.invoiceMetaLayout}
                        onChange={(e) => updateDesign('invoiceMetaLayout', e.target.value as PrintInvoiceMetaLayout)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="grid">شبكة بطاقتين متقابلتين</option>
                        <option value="stacked">قائمة رأسية مفصّلة</option>
                        <option value="inline">شريط أفقي مدمج</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={design.invoiceShowUnitTaxColumn}
                        onChange={(e) => updateDesign('invoiceShowUnitTaxColumn', e.target.checked)}
                        className="rounded border-slate-300 text-teal-700"
                      />
                      <span>إظهار عمود ضريبة كل سطر داخل جدول الفاتورة</span>
                    </label>
                  </div>
                )}

                {docSpecificBodyTarget === 'booking_voucher' && (
                  <div className="space-y-2.5">
                    <div>
                      <label htmlFor="ps-voucher-layout" className="block text-[11px] font-medium text-slate-600 mb-1">
                        هيكل عرض بنود الرحلة والخدمات
                      </label>
                      <select
                        id="ps-voucher-layout"
                        value={design.voucherLayout}
                        onChange={(e) => updateDesign('voucherLayout', e.target.value as PrintVoucherItemsLayout)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="cards">بطاقات خدمات تفصيلية</option>
                        <option value="timeline">مسار زمني متسلسل للرحلة (Timeline)</option>
                        <option value="compact_table">جدول مسارات مختصر</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-1 gap-1.5">
                      <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={design.showPassengersTable}
                          onChange={(e) => updateDesign('showPassengersTable', e.target.checked)}
                          className="rounded border-slate-300 text-teal-700"
                        />
                        <span>إظهار جدول أسماء المسافرين وأرقام الجوازات</span>
                      </label>
                      <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={design.showFinancialSummary}
                          onChange={(e) => updateDesign('showFinancialSummary', e.target.checked)}
                          className="rounded border-slate-300 text-teal-700"
                        />
                        <span>إظهار القيمة الإجمالية للحجز في القسيمة</span>
                      </label>
                    </div>
                  </div>
                )}

                {docSpecificBodyTarget === 'report' && (
                  <div className="space-y-2.5">
                    <div>
                      <label htmlFor="ps-report-density" className="block text-[11px] font-medium text-slate-600 mb-1">
                        كثافة صفوف جداول التقارير
                      </label>
                      <select
                        id="ps-report-density"
                        value={design.reportDensity}
                        onChange={(e) => updateDesign('reportDensity', e.target.value as PrintReportDensity)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="comfortable">مريح للقراءة والتدقيق</option>
                        <option value="compact">مكثّف لاستيعاب عدد صفوف أكبر</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={design.reportShowScopeBanner}
                        onChange={(e) => updateDesign('reportShowScopeBanner', e.target.checked)}
                        className="rounded border-slate-300 text-teal-700"
                      />
                      <span>إظهار شريط نطاق الفترة والعملة أعلى التقرير</span>
                    </label>
                  </div>
                )}

                {docSpecificBodyTarget === 'receipt_voucher' && (
                  <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={design.receiptShowAmountWordsBox}
                      onChange={(e) => updateDesign('receiptShowAmountWordsBox', e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>إبراز قيمة السند داخل شارة ملوّنة واضحة</span>
                  </label>
                )}
              </div>
            </div>
          )}

          {sectionTab === 'identity' && (
            <div className="space-y-4">
              {/* Logo Upload */}
              <div className="flex flex-wrap items-center gap-3.5 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <div className="w-16 h-16 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
                  {logoDataUrl ? (
                    <img src={logoDataUrl} alt="شعار الشركة" className="w-full h-full object-contain p-1" />
                  ) : (
                    <Building2 className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                <div className="flex-1 min-w-[180px] space-y-1.5">
                  <div className="text-xs font-bold text-slate-800">شعار الشركة في المطبوعات (Logo)</div>
                  <div className="text-[11px] text-slate-500">PNG / JPG / WEBP / SVG حتى 500 كيلوبايت</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>رفع شعار</span>
                      <input
                        type="file"
                        accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={(e) => handleUploadImage(e, 'logo')}
                        disabled={!canEdit}
                        className="sr-only"
                      />
                    </label>
                    {logoDataUrl && canEdit && (
                      <button
                        type="button"
                        onClick={() => setLogoDataUrl(null)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>إزالة</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="ps-company-name" className="block text-xs font-medium text-slate-700 mb-1">
                    اسم الشركة الرسمي
                  </label>
                  <input
                    id="ps-company-name"
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    disabled={!canEdit}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ps-brand-title" className="block text-xs font-medium text-slate-700 mb-1">
                    اسم العلامة التجارية
                  </label>
                  <input
                    id="ps-brand-title"
                    type="text"
                    value={brandTitle}
                    onChange={(e) => setBrandTitle(e.target.value)}
                    disabled={!canEdit}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ps-slogan" className="block text-xs font-medium text-slate-700 mb-1">
                    الشعار النصي (Slogan)
                  </label>
                  <input
                    id="ps-slogan"
                    type="text"
                    value={companySlogan}
                    onChange={(e) => setCompanySlogan(e.target.value)}
                    disabled={!canEdit}
                    placeholder="حلول السفر والسياحة المتكاملة"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ps-header-title" className="block text-xs font-medium text-slate-700 mb-1">
                    عنوان فرعي مخصص للترويسة
                  </label>
                  <input
                    id="ps-header-title"
                    type="text"
                    value={design.headerTitleAr}
                    onChange={(e) => updateDesign('headerTitleAr', e.target.value)}
                    disabled={!canEdit}
                    placeholder="مثال: الفرع الرئيسي — قسم الحجوزات"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ps-phone" className="block text-xs font-medium text-slate-700 mb-1">
                    رقم الهاتف
                  </label>
                  <input
                    id="ps-phone"
                    type="text"
                    dir="ltr"
                    value={companyPhone}
                    onChange={(e) => setCompanyPhone(e.target.value)}
                    disabled={!canEdit}
                    className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ps-email" className="block text-xs font-medium text-slate-700 mb-1">
                    البريد الإلكتروني
                  </label>
                  <input
                    id="ps-email"
                    type="email"
                    dir="ltr"
                    value={companyEmail}
                    onChange={(e) => setCompanyEmail(e.target.value)}
                    disabled={!canEdit}
                    className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ps-tax" className="block text-xs font-medium text-slate-700 mb-1">
                    الرقم الضريبي
                  </label>
                  <input
                    id="ps-tax"
                    type="text"
                    dir="ltr"
                    value={taxNumber}
                    onChange={(e) => setTaxNumber(e.target.value)}
                    disabled={!canEdit}
                    className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="ps-license" className="block text-xs font-medium text-slate-700 mb-1">
                    رقم الترخيص / IATA
                  </label>
                  <input
                    id="ps-license"
                    type="text"
                    dir="ltr"
                    value={licenseNumber}
                    onChange={(e) => setLicenseNumber(e.target.value)}
                    disabled={!canEdit}
                    className="w-full px-3 py-2 text-sm font-mono text-left border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ps-address" className="block text-xs font-medium text-slate-700 mb-1">
                  العنوان الكامل في المطبوعات
                </label>
                <input
                  id="ps-address"
                  type="text"
                  value={companyAddress}
                  onChange={(e) => setCompanyAddress(e.target.value)}
                  disabled={!canEdit}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          )}

          {sectionTab === 'layout' && (
            <div className="space-y-4">
              {/* Print Accent Color */}
              <div>
                <div className="text-xs font-bold text-slate-700 mb-2">لون هوية المطبوعات</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(Object.keys(PRINT_ACCENT_PALETTES) as PrintAccentColor[]).map((key) => {
                    const item = PRINT_ACCENT_PALETTES[key];
                    const active = design.accentColor === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => updateDesign('accentColor', key)}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                          active ? 'border-teal-700 bg-teal-50/70 text-slate-900' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className="w-4 h-4 rounded-md shrink-0 border border-black/10"
                          style={{ backgroundColor: item.primaryHex }}
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Logo Position & Size */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="ps-logo-pos" className="block text-xs font-bold text-slate-700 mb-1">
                    موضع الشعار في الترويسة
                  </label>
                  <select
                    id="ps-logo-pos"
                    value={design.logoPosition}
                    onChange={(e) => updateDesign('logoPosition', e.target.value as PrintLogoPosition)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="right">يمين الترويسة (قياسي عربي)</option>
                    <option value="center">منتصف الترويسة (رسمي متمركز)</option>
                    <option value="left">يسار الترويسة</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="ps-logo-size" className="block text-xs font-bold text-slate-700 mb-1">
                    حجم الشعار المطبوع
                  </label>
                  <select
                    id="ps-logo-size"
                    value={design.logoSize}
                    onChange={(e) => updateDesign('logoSize', e.target.value as PrintLogoSize)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="sm">صغير (مدمج)</option>
                    <option value="md">متوسط (قياسي)</option>
                    <option value="lg">كبير (بارز)</option>
                  </select>
                </div>
              </div>

              {/* Paper Size, Margins, Font Scale */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="ps-paper-size" className="block text-xs font-bold text-slate-700 mb-1">
                    مقاس الورق
                  </label>
                  <select
                    id="ps-paper-size"
                    value={design.paperSize}
                    onChange={(e) => updateDesign('paperSize', e.target.value as PrintPaperSize)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="A4">ورق رسمي A4</option>
                    <option value="THERMAL_80">حراري 80mm</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="ps-margin" className="block text-xs font-bold text-slate-700 mb-1">
                    الهوامش
                  </label>
                  <select
                    id="ps-margin"
                    value={design.marginSize}
                    onChange={(e) => updateDesign('marginSize', e.target.value as PrintMarginSize)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="narrow">ضيقة</option>
                    <option value="normal">قياسية</option>
                    <option value="wide">واسعة</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="ps-font-scale" className="block text-xs font-bold text-slate-700 mb-1">
                    حجم خط الطباعة
                  </label>
                  <select
                    id="ps-font-scale"
                    value={design.fontScale}
                    onChange={(e) => updateDesign('fontScale', e.target.value as PrintFontScale)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="sm">مكثف</option>
                    <option value="md">قياسي</option>
                    <option value="lg">كبير</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {sectionTab === 'stamp' && (
            <div className="space-y-4">
              {/* Stamp Upload */}
              <div className="flex flex-wrap items-center gap-3.5 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <div className="w-16 h-16 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
                  {stampDataUrl ? (
                    <img src={stampDataUrl} alt="الختم الرسمي" className="w-full h-full object-contain p-1" />
                  ) : (
                    <Stamp className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                <div className="flex-1 min-w-[180px] space-y-1.5">
                  <div className="text-xs font-bold text-slate-800">صورة الختم الرسمي / التوقيع الإلكتروني</div>
                  <div className="text-[11px] text-slate-500">يفضّل PNG بخلفية شفافة حتى 500 كيلوبايت</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>رفع الختم</span>
                      <input
                        type="file"
                        accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={(e) => handleUploadImage(e, 'stamp')}
                        disabled={!canEdit}
                        className="sr-only"
                      />
                    </label>
                    {stampDataUrl && canEdit && (
                      <button
                        type="button"
                        onClick={() => setStampDataUrl(null)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>إزالة</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="ps-footer-note" className="block text-xs font-bold text-slate-700 mb-1">
                  ملاحظة التذييل الثابتة (الحسابات البنكية، الشروط والأحكام)
                </label>
                <textarea
                  id="ps-footer-note"
                  rows={3}
                  value={printFooterNote}
                  onChange={(e) => setPrintFooterNote(e.target.value)}
                  disabled={!canEdit}
                  placeholder="مثال: التذاكر المصدرة تخضع لأنظمة شركات الطيران · الحساب البنكي للشركة..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={design.showSignatures}
                    onChange={(e) => updateDesign('showSignatures', e.target.checked)}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>إظهار خانات التوقيع والختم أسفل المستند</span>
                </label>

                {design.showSignatures && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="ps-sig-right" className="block text-[11px] font-medium text-slate-600 mb-1">
                        مسمى التوقيع الأيمن (مع الختم)
                      </label>
                      <input
                        id="ps-sig-right"
                        type="text"
                        value={design.signatureRightLabel}
                        onChange={(e) => updateDesign('signatureRightLabel', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="ps-sig-left" className="block text-[11px] font-medium text-slate-600 mb-1">
                        مسمى التوقيع الأيسر
                      </label>
                      <input
                        id="ps-sig-left"
                        type="text"
                        value={design.signatureLeftLabel}
                        onChange={(e) => updateDesign('signatureLeftLabel', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={design.showWatermark}
                    onChange={(e) => updateDesign('showWatermark', e.target.checked)}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>إضافة علامة مائية خفيفة في خلفية الورقة (Watermark)</span>
                </label>

                {design.showWatermark && (
                  <div>
                    <label htmlFor="ps-watermark-txt" className="block text-[11px] font-medium text-slate-600 mb-1">
                      نص العلامة المائية (يُستخدم اسم الشركة تلقائياً إذا تُرك فارغاً)
                    </label>
                    <input
                      id="ps-watermark-txt"
                      type="text"
                      value={design.watermarkText}
                      onChange={(e) => updateDesign('watermarkText', e.target.value)}
                      placeholder={companyName || 'نسخة أصلية معتمدة'}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {sectionTab === 'elements' && (
            <div className="space-y-2.5">
              <div className="text-xs font-bold text-slate-700 mb-1">التحكم في العناصر الظاهرة داخل المطبوعات</div>
              {(
                [
                  ['showLogo', 'إظهار شعار الشركة في الترويسة'],
                  ['showCompanyContact', 'إظهار بيانات التواصل والعنوان (هاتف، بريد، عنوان)'],
                  ['showTaxAndLicense', 'إظهار الرقم الضريبي ورقم الترخيص السياحي'],
                  ['showQrCode', 'إظهار رمز الاستجابة السريعة QR في الفواتير والقسائم'],
                  ['showPassengersTable', 'إظهار جدول أسماء المسافرين وأرقام الجوازات في قسائم الرحلات'],
                  ['showFinancialSummary', 'إظهار القيمة الإجمالية للحجز في قسائم الرحلات'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer"
                >
                  <span className="text-xs font-medium text-slate-800">{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(design[key])}
                    onChange={(e) => updateDesign(key, e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 shrink-0"
                  />
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Live Paper Preview Column */}
        <div className="xl:col-span-7 space-y-3 min-w-0">
          {/* Preview Document Type Bar */}
          <div className="erp-card p-3 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-700">
              <Eye className="w-4 h-4 text-teal-700 shrink-0" />
              <span>معاينة فورية:</span>
              <span className="px-2 py-0.5 text-[11px] font-semibold rounded-md bg-teal-50 text-teal-800 border border-teal-200">
                {PRINT_TEMPLATE_META[effectivePreviewDesign.templateStyle].label}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {PREVIEW_DOCS.map((doc) => {
                const Icon = doc.icon;
                const active = previewDoc === doc.id;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => handleSelectPreviewDoc(doc.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{doc.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Paper Canvas */}
          <div className="bg-slate-100 border border-slate-200 rounded-2xl p-4 sm:p-6 overflow-x-auto print:bg-transparent print:border-0 print:p-0 print:overflow-visible">
            <div
              data-testid="print-studio-preview-sheet"
              data-sheet-paper-size={effectivePreviewDesign.paperSize}
              data-sheet-margin={effectivePreviewDesign.marginSize}
              data-sheet-font-scale={effectivePreviewDesign.fontScale}
              style={{
                ...getPrintPreviewSheetStyle(effectivePreviewDesign),
                ...(previewStructure.frameInlineStyle || {}),
              }}
              className={`erp-paper-sheet print-only-area mx-auto rounded-lg relative ${previewStructure.frameClass}`}
            >
              <PrintSheetStructureOverlay settings={draftSettings} designOverride={effectivePreviewDesign} documentType={activePreviewDocType} />
              <PrintWatermark settings={draftSettings} designOverride={effectivePreviewDesign} documentType={activePreviewDocType} />

              {previewDoc === 'invoice' && (
                <div className="relative z-10 space-y-4">
                  <PrintDocumentHeader
                    settings={draftSettings}
                    designOverride={effectivePreviewDesign}
                    documentType="invoice"
                    documentTypeLabel="فاتورة ضريبية"
                    documentNumber="INV-2026-0048"
                    documentDate={todayIso}
                    qrDataUrl={sampleQrUrl}
                    qrCaption="ZATCA QR"
                  />

                  <div
                    className={`${previewStructure.infoCardClass} p-3 text-xs ${
                      effectivePreviewDesign.invoiceMetaLayout === 'stacked'
                        ? 'space-y-2'
                        : effectivePreviewDesign.invoiceMetaLayout === 'inline'
                          ? 'flex flex-wrap items-center justify-between gap-3'
                          : 'grid grid-cols-2 gap-3'
                    }`}
                  >
                    <div>
                      <div className="text-slate-500">العميل:</div>
                      <div className="font-bold text-slate-900 mt-0.5">شركة النخبة للأعمال والسياحة</div>
                    </div>
                    <div>
                      <div className="text-slate-500">طريقة السداد:</div>
                      <div className="font-semibold text-slate-900 mt-0.5">تحويل بنكي</div>
                    </div>
                  </div>

                  <table className={`w-full text-xs ${previewStructure.tableBorderClass}`}>
                    <thead
                      className="border-b border-slate-200 print-preserve-accent"
                      style={{ backgroundColor: palette.tableHeaderBgHex, color: palette.badgeTextHex }}
                    >
                      <tr>
                        <th className={`text-right ${previewStructure.cellPaddingClass}`}>البند</th>
                        <th className={`text-center ${previewStructure.cellPaddingClass}`}>الكمية</th>
                        <th className={`text-left ${previewStructure.cellPaddingClass}`}>سعر الوحدة</th>
                        {effectivePreviewDesign.invoiceShowUnitTaxColumn && (
                          <th className={`text-left ${previewStructure.cellPaddingClass}`}>الضريبة</th>
                        )}
                        <th className={`text-left ${previewStructure.cellPaddingClass}`}>الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      <tr>
                        <td className={`${previewStructure.cellPaddingClass} text-slate-900`}>
                          تذكرتا طيران دولي ذهاب وعودة — إسطنبول
                        </td>
                        <td className={`${previewStructure.cellPaddingClass} text-center font-mono`}>2</td>
                        <td className={`${previewStructure.cellPaddingClass} text-left font-mono`} dir="ltr">
                          {formatMoney(45000, currency)}
                        </td>
                        {effectivePreviewDesign.invoiceShowUnitTaxColumn && (
                          <td className={`${previewStructure.cellPaddingClass} text-left font-mono`} dir="ltr">
                            {formatMoney(13500, currency)}
                          </td>
                        )}
                        <td className={`${previewStructure.cellPaddingClass} text-left font-mono font-bold`} dir="ltr">
                          {formatMoney(90000, currency)}
                        </td>
                      </tr>
                      <tr>
                        <td className={`${previewStructure.cellPaddingClass} text-slate-900`}>
                          إقامة فندقية 5 ليالٍ مع إفطار
                        </td>
                        <td className={`${previewStructure.cellPaddingClass} text-center font-mono`}>1</td>
                        <td className={`${previewStructure.cellPaddingClass} text-left font-mono`} dir="ltr">
                          {formatMoney(65000, currency)}
                        </td>
                        {effectivePreviewDesign.invoiceShowUnitTaxColumn && (
                          <td className={`${previewStructure.cellPaddingClass} text-left font-mono`} dir="ltr">
                            {formatMoney(9750, currency)}
                          </td>
                        )}
                        <td className={`${previewStructure.cellPaddingClass} text-left font-mono font-bold`} dir="ltr">
                          {formatMoney(65000, currency)}
                        </td>
                      </tr>
                    </tbody>
                  </table>

                  <div className="flex justify-end">
                    <div className="w-60 space-y-1 text-xs">
                      <div className="flex justify-between text-slate-600">
                        <span>المجموع الفرعي:</span>
                        <span className="font-mono" dir="ltr">{formatMoney(155000, currency)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>الضريبة (15%):</span>
                        <span className="font-mono" dir="ltr">{formatMoney(23250, currency)}</span>
                      </div>
                      <div
                        className="flex justify-between font-extrabold text-sm pt-1.5 border-t print-preserve-accent"
                        style={{ borderColor: palette.primaryHex, color: palette.badgeTextHex }}
                      >
                        <span>الإجمالي المستحق:</span>
                        <span className="font-mono" dir="ltr">{formatMoney(178250, currency)}</span>
                      </div>
                    </div>
                  </div>

                  <PrintDocumentFooter settings={draftSettings} designOverride={effectivePreviewDesign} documentType={activePreviewDocType} />
                </div>
              )}

              {previewDoc === 'voucher_travel' && (
                <div className="relative z-10 space-y-4">
                  <PrintDocumentHeader
                    settings={draftSettings}
                    designOverride={effectivePreviewDesign}
                    documentType="booking_voucher"
                    documentTypeLabel="قسيمة وبرنامج رحلة"
                    documentNumber="BK-2026-0112"
                    documentDate={todayIso}
                    extraMeta={[{ label: 'PNR', value: 'XK7M9P', ltr: true }]}
                    qrDataUrl={sampleQrUrl}
                  />

                  <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 text-xs ${previewStructure.infoCardClass}`}>
                    <div className="space-y-1">
                      <div><span className="text-slate-500">المسافر الرئيسي: </span><strong className="text-slate-900">أحمد كريم المنصور</strong></div>
                      <div><span className="text-slate-500">البرنامج: </span><strong className="text-slate-900">رحلة إسطنبول العائلية 6 أيام</strong></div>
                    </div>
                    <div className="space-y-1">
                      <div><span className="text-slate-500">الوجهة: </span><strong className="text-slate-900">إسطنبول — تركيا</strong></div>
                      <div><span className="text-slate-500">تاريخ السفر: </span><span className="font-mono font-semibold" dir="ltr">{formatUiDate(todayIso)}</span></div>
                    </div>
                  </div>

                  {effectivePreviewDesign.voucherLayout === 'compact_table' ? (
                    <table className={`w-full text-xs ${previewStructure.tableBorderClass}`}>
                      <thead
                        className="border-b border-slate-200 print-preserve-accent"
                        style={{ backgroundColor: palette.tableHeaderBgHex, color: palette.badgeTextHex }}
                      >
                        <tr>
                          <th className={`text-right ${previewStructure.cellPaddingClass}`}>الخدمة</th>
                          <th className={`text-right ${previewStructure.cellPaddingClass}`}>البيان</th>
                          <th className={`text-right ${previewStructure.cellPaddingClass}`}>المرجع</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        <tr>
                          <td className={`${previewStructure.cellPaddingClass} font-bold`}>1. تذكرة طيران</td>
                          <td className={previewStructure.cellPaddingClass}>الخطوط التركية — بغداد إلى إسطنبول</td>
                          <td className={`${previewStructure.cellPaddingClass} font-mono`} dir="ltr">TK-118</td>
                        </tr>
                        <tr>
                          <td className={`${previewStructure.cellPaddingClass} font-bold`}>2. إقامة فندقية</td>
                          <td className={previewStructure.cellPaddingClass}>فندق سويس هوتيل البوسفور (5 ليالٍ)</td>
                          <td className={`${previewStructure.cellPaddingClass} font-mono`} dir="ltr">HTL-902</td>
                        </tr>
                      </tbody>
                    </table>
                  ) : effectivePreviewDesign.voucherLayout === 'timeline' ? (
                    <div className="space-y-2.5 border-r-2 pr-3.5 mr-1.5 text-xs" style={{ borderColor: palette.primaryHex }}>
                      <div className="relative border border-slate-200 rounded-lg p-2.5 bg-white">
                        <span
                          aria-hidden="true"
                          className="absolute -right-[21px] top-3 w-2.5 h-2.5 rounded-full border-2 border-white print-preserve-accent"
                          style={{ backgroundColor: palette.primaryHex }}
                        />
                        <div className="font-bold text-slate-900">1. تذكرة طيران — الخطوط التركية</div>
                        <div className="text-slate-600 font-mono" dir="ltr">TK-118 · 10:30 AM</div>
                      </div>
                      <div className="relative border border-slate-200 rounded-lg p-2.5 bg-white">
                        <span
                          aria-hidden="true"
                          className="absolute -right-[21px] top-3 w-2.5 h-2.5 rounded-full border-2 border-white print-preserve-accent"
                          style={{ backgroundColor: palette.primaryHex }}
                        />
                        <div className="font-bold text-slate-900">2. إقامة فندقية — سويس هوتيل البوسفور</div>
                        <div className="text-slate-600">5 ليالٍ مع وجبة الإفطار</div>
                      </div>
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-lg p-3 space-y-1.5 text-xs bg-white">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="px-2 py-0.5 rounded font-bold text-[11px] print-preserve-accent"
                          style={{ backgroundColor: palette.softBgHex, color: palette.badgeTextHex }}
                        >
                          1. تذكرة طيران
                        </span>
                        <span className="font-mono text-slate-600" dir="ltr">TK-118 · 10:30 AM</span>
                      </div>
                      <div className="font-semibold text-slate-900">الخطوط التركية — بغداد إلى مطار إسطنبول</div>
                    </div>
                  )}

                  {effectivePreviewDesign.showPassengersTable && (
                    <table className={`w-full text-xs ${previewStructure.tableBorderClass}`}>
                      <thead
                        className="border-b border-slate-200 print-preserve-accent"
                        style={{ backgroundColor: palette.tableHeaderBgHex, color: palette.badgeTextHex }}
                      >
                        <tr>
                          <th className={`text-right ${previewStructure.cellPaddingClass}`}>#</th>
                          <th className={`text-right ${previewStructure.cellPaddingClass}`}>الاسم الكامل</th>
                          <th className={`text-right ${previewStructure.cellPaddingClass}`}>رقم الجواز</th>
                          <th className={`text-right ${previewStructure.cellPaddingClass}`}>الجنسية</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        <tr>
                          <td className={`${previewStructure.cellPaddingClass} font-mono`}>1</td>
                          <td className={`${previewStructure.cellPaddingClass} font-semibold`}>أحمد كريم المنصور</td>
                          <td className={`${previewStructure.cellPaddingClass} font-mono`} dir="ltr">A19402811</td>
                          <td className={previewStructure.cellPaddingClass}>عراقي</td>
                        </tr>
                        <tr>
                          <td className={`${previewStructure.cellPaddingClass} font-mono`}>2</td>
                          <td className={`${previewStructure.cellPaddingClass} font-semibold`}>سارة محمد المنصور</td>
                          <td className={`${previewStructure.cellPaddingClass} font-mono`} dir="ltr">A19402812</td>
                          <td className={previewStructure.cellPaddingClass}>عراقي</td>
                        </tr>
                      </tbody>
                    </table>
                  )}

                  {effectivePreviewDesign.showFinancialSummary && (
                    <div className="grid grid-cols-3 gap-2.5 text-xs">
                      <div className={`${previewStructure.infoCardClass} p-2.5`}>
                        <div className="text-slate-500">إجمالي البرنامج</div>
                        <div className="font-mono font-bold text-slate-900 mt-0.5" dir="ltr">{formatMoney(145000, currency)}</div>
                      </div>
                      <div className={`${previewStructure.infoCardClass} p-2.5`}>
                        <div className="text-slate-500">المدفوع</div>
                        <div className="font-mono font-bold text-emerald-700 mt-0.5" dir="ltr">{formatMoney(100000, currency)}</div>
                      </div>
                      <div className={`${previewStructure.infoCardClass} p-2.5`}>
                        <div className="text-slate-500">المتبقي</div>
                        <div className="font-mono font-bold text-amber-700 mt-0.5" dir="ltr">{formatMoney(45000, currency)}</div>
                      </div>
                    </div>
                  )}

                  <PrintDocumentFooter settings={draftSettings} designOverride={effectivePreviewDesign} documentType={activePreviewDocType} />
                </div>
              )}

              {previewDoc === 'report' && (
                <div className="relative z-10 space-y-4">
                  <PrintDocumentHeader
                    settings={draftSettings}
                    designOverride={effectivePreviewDesign}
                    documentType="report"
                    documentTypeLabel="تقرير مالي معتمد"
                    documentNumber="FIN-RPT-Q1"
                    documentDate={todayIso}
                    subtitle="ملخص قائمة الدخل وميزان المراجعة للفترة المختارة"
                  />

                  {effectivePreviewDesign.reportShowScopeBanner && (
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs print-preserve-accent"
                      style={{
                        backgroundColor: palette.softBgHex,
                        borderColor: palette.borderHex,
                        color: palette.badgeTextHex,
                      }}
                    >
                      <span>
                        نطاق الفترة: <strong className="font-mono" dir="ltr">2026-01-01 ← {todayIso}</strong>
                      </span>
                      <span>
                        العملة: <strong className="font-mono">{currency}</strong>
                      </span>
                    </div>
                  )}

                  <table className={`w-full text-xs ${previewStructure.tableBorderClass}`}>
                    <thead
                      className="border-b border-slate-200 print-preserve-accent"
                      style={{ backgroundColor: palette.tableHeaderBgHex, color: palette.badgeTextHex }}
                    >
                      <tr>
                        <th className={`text-right ${effectivePreviewDesign.reportDensity === 'compact' ? 'px-2 py-1' : previewStructure.cellPaddingClass}`}>رمز الحساب</th>
                        <th className={`text-right ${effectivePreviewDesign.reportDensity === 'compact' ? 'px-2 py-1' : previewStructure.cellPaddingClass}`}>اسم الحساب</th>
                        <th className={`text-left ${effectivePreviewDesign.reportDensity === 'compact' ? 'px-2 py-1' : previewStructure.cellPaddingClass}`}>مدين</th>
                        <th className={`text-left ${effectivePreviewDesign.reportDensity === 'compact' ? 'px-2 py-1' : previewStructure.cellPaddingClass}`}>دائن</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {[
                        ['1101', 'الصندوق النقدي الرئيسي', 840000, 0],
                        ['4101', 'إيرادات تذاكر وبرامج سياحية', 0, 1260000],
                        ['5101', 'تكاليف الموردين وشركات الطيران', 420000, 0],
                      ].map(([code, name, debit, credit]) => {
                        const rowPad = effectivePreviewDesign.reportDensity === 'compact' ? 'px-2 py-1' : previewStructure.cellPaddingClass;
                        return (
                          <tr key={String(code)}>
                            <td className={`${rowPad} font-mono`}>{code}</td>
                            <td className={rowPad}>{name}</td>
                            <td className={`${rowPad} text-left font-mono`} dir="ltr">{formatMoney(Number(debit), currency)}</td>
                            <td className={`${rowPad} text-left font-mono`} dir="ltr">{formatMoney(Number(credit), currency)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  <PrintDocumentFooter settings={draftSettings} designOverride={effectivePreviewDesign} documentType={activePreviewDocType} />
                </div>
              )}

              {previewDoc === 'receipt' && (
                <div className="relative z-10 space-y-4">
                  <PrintDocumentHeader
                    settings={draftSettings}
                    designOverride={effectivePreviewDesign}
                    documentType="receipt_voucher"
                    documentTypeLabel="سند قبض مالي"
                    documentNumber="RCV-2026-0219"
                    documentDate={todayIso}
                    qrDataUrl={sampleQrUrl}
                  />

                  <div className={`${previewStructure.infoCardClass} p-4 space-y-3 text-xs`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-slate-500">استلمنا من السيد / السادة: </span>
                        <strong className="text-slate-900 text-sm">مؤسسة الأفق للسفر</strong>
                      </div>
                      {effectivePreviewDesign.receiptShowAmountWordsBox ? (
                        <div
                          className="px-3 py-1 rounded-md font-mono font-extrabold text-sm print-preserve-accent"
                          style={{
                            backgroundColor: palette.softBgHex,
                            color: palette.badgeTextHex,
                            border: `1px solid ${palette.borderHex}`,
                          }}
                          dir="ltr"
                        >
                          {formatMoney(125000, currency)}
                        </div>
                      ) : (
                        <div className="font-mono font-extrabold text-sm text-slate-900" dir="ltr">
                          {formatMoney(125000, currency)}
                        </div>
                      )}
                    </div>
                    <div>
                      <span className="text-slate-500">حساب الإيداع: </span>
                      <strong className="text-slate-900">1102 — المصرف التجاري الرئيسي</strong>
                    </div>
                    <div>
                      <span className="text-slate-500">وذلك عن: </span>
                      <span className="text-slate-800">دفعة مؤكدة لحساب برنامج حجز رقم BK-2026-0112</span>
                    </div>
                  </div>

                  <PrintDocumentFooter settings={draftSettings} designOverride={effectivePreviewDesign} documentType={activePreviewDocType} />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
