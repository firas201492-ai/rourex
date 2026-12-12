export interface WhatsAppDispatchInput {
  recipientPhone: string;
  templateName: string;
  payload: Record<string, string>;
}

export interface WhatsAppDispatchResult {
  success: boolean;
  providerMessageId?: string;
  error?: string;
  mode: 'meta_cloud_api' | 'local_staging';
}

export interface WhatsAppProvider {
  isLiveConfigured(): boolean;
  sendTemplateMessage(input: WhatsAppDispatchInput): Promise<WhatsAppDispatchResult>;
  sendTextMessage(recipientPhone: string, text: string): Promise<WhatsAppDispatchResult>;
}

export class MetaCloudWhatsAppProvider implements WhatsAppProvider {
  private readonly accessToken: string;
  private readonly phoneNumberId: string;

  constructor(accessToken: string, phoneNumberId: string) {
    this.accessToken = accessToken;
    this.phoneNumberId = phoneNumberId;
  }

  isLiveConfigured(): boolean {
    return Boolean(this.accessToken && this.phoneNumberId);
  }

  async sendTemplateMessage(input: WhatsAppDispatchInput): Promise<WhatsAppDispatchResult> {
    const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(this.phoneNumberId)}/messages`;
    const bodyParameters = Object.values(input.payload).map((text) => ({
      type: 'text',
      text,
    }));

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: input.recipientPhone.replace('+', ''),
        type: 'template',
        template: {
          name: input.templateName,
          language: { code: 'ar' },
          components: [{ type: 'body', parameters: bodyParameters }],
        },
      }),
    });

    const json = (await response.json()) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      return {
        success: false,
        error: json.error?.message || `HTTP ${response.status}`,
        mode: 'meta_cloud_api',
      };
    }

    return {
      success: true,
      providerMessageId: json.messages?.[0]?.id || `wa_${Date.now()}`,
      mode: 'meta_cloud_api',
    };
  }

  async sendTextMessage(recipientPhone: string, text: string): Promise<WhatsAppDispatchResult> {
    const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(this.phoneNumberId)}/messages`;
    const safeBody = (text || '').trim().slice(0, 4096);
    if (!safeBody) {
      return { success: false, error: 'نص الرسالة فارغ', mode: 'meta_cloud_api' };
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipientPhone.replace('+', ''),
        type: 'text',
        text: {
          preview_url: false,
          body: safeBody,
        },
      }),
    });

    const json = (await response.json()) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      return {
        success: false,
        error: json.error?.message || `HTTP ${response.status}`,
        mode: 'meta_cloud_api',
      };
    }

    return {
      success: true,
      providerMessageId: json.messages?.[0]?.id || `wa_txt_${Date.now()}`,
      mode: 'meta_cloud_api',
    };
  }
}

export class LocalStagingWhatsAppProvider implements WhatsAppProvider {
  isLiveConfigured(): boolean {
    return false;
  }

  async sendTemplateMessage(input: WhatsAppDispatchInput): Promise<WhatsAppDispatchResult> {
    return {
      success: true,
      providerMessageId: `local_preview_${Date.now()}_${input.recipientPhone.slice(-4)}`,
      mode: 'local_staging',
    };
  }

  async sendTextMessage(recipientPhone: string, _text: string): Promise<WhatsAppDispatchResult> {
    return {
      success: true,
      providerMessageId: `local_txt_${Date.now()}_${recipientPhone.slice(-4)}`,
      mode: 'local_staging',
    };
  }
}

export function createWhatsAppProvider(): WhatsAppProvider {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
  if (token && phoneId) {
    return new MetaCloudWhatsAppProvider(token, phoneId);
  }
  return new LocalStagingWhatsAppProvider();
}

export function formatWhatsAppMessagePreview(templateName: string, payload: Record<string, string>): string {
  if (templateName === 'booking_confirmed_v1') {
    return `مرحباً ${payload.customer_name || ''}،\nتم تأكيد حجزكم رقم (${payload.booking_number || ''}) إلى ${payload.destination || ''} بتاريخ السفر ${payload.travel_date || ''} (مرجع الحجز: ${payload.pnr_reference || '—'}) بمبلغ ${payload.total_amount || ''} — ${payload.company_name || ''}.`;
  }
  if (templateName === 'travel_reminder_v1') {
    return `تذكير بموعد السفر — مرحباً ${payload.customer_name || ''}،\nموعد رحلتكم (${payload.booking_number || ''}) إلى ${payload.destination || ''} بتاريخ ${payload.travel_date || ''} (مرجع: ${payload.pnr_reference || '—'}). المتبقي للسداد: ${payload.remaining_amount || '0.00'} — ${payload.company_name || ''}.`;
  }
  if (templateName === 'invoice_issued_v1') {
    return `مرحباً ${payload.customer_name || ''}،\nتم إصدار الفاتورة رقم (${payload.document_number || ''}) بتاريخ ${payload.document_date || ''} بمبلغ إجمالي ${payload.total_amount || ''} من ${payload.company_name || ''}.`;
  }
  if (templateName === 'voucher_issued_v1') {
    return `مرحباً ${payload.customer_name || ''}،\nتم قيد ${payload.voucher_kind || 'سند'} رقم (${payload.document_number || ''}) بتاريخ ${payload.document_date || ''} بمبلغ ${payload.total_amount || ''} لدى ${payload.company_name || ''}.`;
  }
  if (templateName === 'customer_loyalty_portal_v1') {
    return `مرحباً ${payload.customer_name || ''}،\nتم تفعيل تطبيقك الخاص في ${payload.program_name || 'برنامج الولاء'} لدى ${payload.company_name || ''}.\nرابط الدخول برقم جوالك (${payload.phone_hint || ''}):\n${payload.portal_url || ''}`;
  }
  if (templateName === 'customer_otp_v1') {
    return `رمز التحقق لتطبيق ${payload.program_name || 'برنامج الولاء'} (${payload.company_name || ''}): ${payload.otp_code || '******'} — صالح لمدة 10 دقائق ولا تشاركه مع أي شخص.`;
  }
  return Object.entries(payload)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}
