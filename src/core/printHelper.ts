export const PRINT_BLOCKED_EVENT = 'erp:print-blocked';

export interface PrintTriggerOptions {
  title?: string;
  fileName?: string;
}

export interface PrintBlockedDetail extends PrintTriggerOptions {
  isInIframe: boolean;
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function sanitizePrintFileName(raw?: string): string {
  const base = (raw || 'document')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const safe = base || 'document';
  return safe.toLowerCase().endsWith('.html') ? safe : `${safe}.html`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function collectDocumentCssText(): string {
  const chunks: string[] = [];
  if (typeof document === 'undefined') return '';
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      const ruleTexts: string[] = [];
      for (const rule of Array.from(rules)) {
        ruleTexts.push(rule.cssText);
      }
      chunks.push(ruleTexts.join('\n'));
    } catch {
      // Cross-origin stylesheet cannot be read via cssRules; ignore safely.
    }
  }
  return chunks.join('\n\n');
}

export function buildStandalonePrintableHtml(options?: PrintTriggerOptions): string | null {
  if (typeof document === 'undefined') return null;
  const activeSheet =
    (document.querySelector('.print-only-area') as HTMLElement | null) ||
    (document.querySelector('main') as HTMLElement | null) ||
    document.body;

  if (!activeSheet) return null;

  const clone = activeSheet.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.no-print').forEach((el) => el.remove());

  [clone, ...Array.from(clone.querySelectorAll('.hidden'))].forEach((el) => {
    const cls = typeof el.className === 'string' ? el.className : '';
    if (cls.includes('print:block')) {
      el.classList.remove('hidden');
      (el as HTMLElement).style.display = 'block';
    } else if (cls.includes('print:flex')) {
      el.classList.remove('hidden');
      (el as HTMLElement).style.display = 'flex';
    } else if (cls.includes('print:grid')) {
      el.classList.remove('hidden');
      (el as HTMLElement).style.display = 'grid';
    } else if (cls.includes('print:inline-block')) {
      el.classList.remove('hidden');
      (el as HTMLElement).style.display = 'inline-block';
    }
  });

  // Ensure scrollable table containers show all columns in the standalone printout
  clone.querySelectorAll('.overflow-x-auto, .overflow-y-auto, .overflow-hidden').forEach((el) => {
    (el as HTMLElement).style.overflow = 'visible';
  });

  const cssText = collectDocumentCssText();
  const rootEl = document.documentElement;
  const sheetPaperSize =
    activeSheet.getAttribute('data-sheet-paper-size') ||
    rootEl.getAttribute('data-paper-size') ||
    'A4';
  const sheetMargin =
    activeSheet.getAttribute('data-sheet-margin') ||
    rootEl.getAttribute('data-print-margin') ||
    'normal';
  const sheetFontScale =
    activeSheet.getAttribute('data-sheet-font-scale') ||
    rootEl.getAttribute('data-print-font-scale') ||
    'md';

  const docTitle = escapeHtml(options?.title?.trim() || document.title || 'مستند للطباعة');
  const maxWidthCss = sheetPaperSize === 'THERMAL_80' ? '80mm' : '210mm';

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl" data-theme="light" data-paper-size="${escapeHtml(sheetPaperSize)}" data-print-margin="${escapeHtml(sheetMargin)}" data-print-font-scale="${escapeHtml(sheetFontScale)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${docTitle}</title>
  <style>
${cssText}
  </style>
  <style>
    html, body {
      background: #f1f5f9 !important;
      color: #0f172a !important;
      margin: 0;
      padding: 0;
      direction: rtl;
    }
    .standalone-print-bar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-family: 'Cairo', 'Tajawal', system-ui, sans-serif;
      font-size: 13px;
    }
    .standalone-print-btn {
      background: #0f766e;
      color: #ffffff;
      border: none;
      border-radius: 8px;
      padding: 8px 16px;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
    }
    .standalone-print-btn:hover {
      background: #115e59;
    }
    .standalone-sheet-host {
      max-width: ${maxWidthCss};
      margin: 20px auto;
      background: #ffffff;
      border-radius: 12px;
      box-shadow: 0 4px 20px rgba(15, 23, 42, 0.08);
    }
    .standalone-sheet-host .print-only-area {
      margin: 0 !important;
      max-width: 100% !important;
      width: 100% !important;
    }
    @media print {
      html, body {
        background: #ffffff !important;
      }
      .standalone-print-bar {
        display: none !important;
      }
      .standalone-sheet-host {
        max-width: 100% !important;
        margin: 0 !important;
        box-shadow: none !important;
        border-radius: 0 !important;
      }
    }
  </style>
</head>
<body>
  <div class="standalone-print-bar no-print">
    <span>${docTitle}</span>
    <button type="button" class="standalone-print-btn" onclick="window.print()">طباعة / حفظ كـ PDF</button>
  </div>
  <div class="standalone-sheet-host">
    ${clone.outerHTML}
  </div>
  <script>
    window.addEventListener('load', function () {
      setTimeout(function () {
        try { window.print(); } catch (e) {}
      }, 300);
    });
  </script>
</body>
</html>`;
}

export function downloadPrintableHtmlSnapshot(options?: PrintTriggerOptions): boolean {
  const html = buildStandalonePrintableHtml(options);
  if (!html || typeof window === 'undefined') return false;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = sanitizePrintFileName(options?.fileName || options?.title);
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}

export function triggerDocumentPrint(options?: PrintTriggerOptions): void {
  if (typeof window === 'undefined') return;

  let printTriggered = false;
  const markTriggered = () => {
    printTriggered = true;
  };

  window.addEventListener('beforeprint', markTriggered);
  window.addEventListener('afterprint', markTriggered);

  let mediaQuery: MediaQueryList | null = null;
  const onMediaChange = (e: MediaQueryListEvent) => {
    if (e.matches) {
      printTriggered = true;
    }
  };
  if (typeof window.matchMedia === 'function') {
    mediaQuery = window.matchMedia('print');
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', onMediaChange);
    }
  }

  try {
    if (typeof window.print === 'function') {
      window.print();
    }
  } catch {
    printTriggered = false;
  }

  window.setTimeout(() => {
    window.removeEventListener('beforeprint', markTriggered);
    window.removeEventListener('afterprint', markTriggered);
    if (mediaQuery && typeof mediaQuery.removeEventListener === 'function') {
      mediaQuery.removeEventListener('change', onMediaChange);
    }

    if (!printTriggered) {
      window.dispatchEvent(
        new CustomEvent<PrintBlockedDetail>(PRINT_BLOCKED_EVENT, {
          detail: {
            title: options?.title,
            fileName: options?.fileName,
            isInIframe: isEmbeddedIframe(),
          },
        })
      );
    }
  }, 260);
}
