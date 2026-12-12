import { normalizePhoneE164 } from './accounting.ts';
import type { UserRole } from './types.ts';

export type WhatsAppAgentToolName =
  | 'get_dashboard_summary'
  | 'list_operational_alerts'
  | 'search_bookings'
  | 'get_booking_details'
  | 'create_booking'
  | 'update_booking_status'
  | 'record_booking_payment'
  | 'search_parties'
  | 'create_party'
  | 'get_party_statement'
  | 'list_invoices'
  | 'issue_invoice_from_booking'
  | 'record_voucher'
  | 'record_operating_expense'
  | 'list_quotations'
  | 'create_quotation'
  | 'convert_quotation_to_booking'
  | 'get_financial_reports_summary'
  | 'create_treasury_transfer';

export const WHATSAPP_AGENT_TOOL_ALLOWED_ROLES: Record<WhatsAppAgentToolName, ReadonlyArray<UserRole>> = {
  get_dashboard_summary: ['ADMIN', 'ACCOUNTANT', 'AGENT', 'VIEWER'],
  list_operational_alerts: ['ADMIN', 'ACCOUNTANT', 'AGENT', 'VIEWER'],
  search_bookings: ['ADMIN', 'ACCOUNTANT', 'AGENT', 'VIEWER'],
  get_booking_details: ['ADMIN', 'ACCOUNTANT', 'AGENT', 'VIEWER'],
  create_booking: ['ADMIN', 'ACCOUNTANT', 'AGENT'],
  update_booking_status: ['ADMIN', 'ACCOUNTANT', 'AGENT'],
  record_booking_payment: ['ADMIN', 'ACCOUNTANT', 'AGENT'],
  search_parties: ['ADMIN', 'ACCOUNTANT', 'AGENT', 'VIEWER'],
  create_party: ['ADMIN', 'ACCOUNTANT', 'AGENT'],
  get_party_statement: ['ADMIN', 'ACCOUNTANT', 'AGENT', 'VIEWER'],
  list_invoices: ['ADMIN', 'ACCOUNTANT', 'AGENT', 'VIEWER'],
  issue_invoice_from_booking: ['ADMIN', 'ACCOUNTANT', 'AGENT'],
  record_voucher: ['ADMIN', 'ACCOUNTANT'],
  record_operating_expense: ['ADMIN', 'ACCOUNTANT'],
  list_quotations: ['ADMIN', 'ACCOUNTANT', 'AGENT', 'VIEWER'],
  create_quotation: ['ADMIN', 'ACCOUNTANT', 'AGENT'],
  convert_quotation_to_booking: ['ADMIN', 'ACCOUNTANT', 'AGENT'],
  get_financial_reports_summary: ['ADMIN', 'ACCOUNTANT'],
  create_treasury_transfer: ['ADMIN', 'ACCOUNTANT'],
};

export const WHATSAPP_AGENT_MUTATING_TOOLS: ReadonlySet<WhatsAppAgentToolName> = new Set([
  'create_booking',
  'update_booking_status',
  'record_booking_payment',
  'create_party',
  'issue_invoice_from_booking',
  'record_voucher',
  'record_operating_expense',
  'create_quotation',
  'convert_quotation_to_booking',
  'create_treasury_transfer',
]);

export function isToolAllowedForRole(toolName: WhatsAppAgentToolName, role: UserRole): boolean {
  const allowed = WHATSAPP_AGENT_TOOL_ALLOWED_ROLES[toolName];
  if (!allowed) return false;
  return allowed.includes(role);
}

/**
 * Normalizes incoming Meta Cloud API sender numbers (often digits-only like "966501234567")
 * or standard E.164 strings into "+<country><number>". Returns null if invalid.
 */
export function normalizeIncomingWebhookPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/[\s\-().]/g, '');
  const candidate = /^\d{8,15}$/.test(stripped) && !stripped.startsWith('0')
    ? `+${stripped}`
    : stripped;
  try {
    return normalizePhoneE164(candidate);
  } catch {
    return null;
  }
}

export interface IncomingWhatsAppTextMessage {
  waMessageId: string;
  fromPhoneRaw: string;
  fromPhoneE164: string | null;
  text: string;
}

/**
 * Extracts valid inbound text messages from a Meta WhatsApp Cloud API webhook payload.
 * Status callbacks and non-text media events are safely ignored.
 */
export function extractIncomingWhatsAppTextMessages(payload: unknown): IncomingWhatsAppTextMessage[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as { entry?: Array<{ changes?: Array<{ value?: { messages?: unknown[] } }> }> };
  if (!Array.isArray(root.entry)) return [];

  const extracted: IncomingWhatsAppTextMessage[] = [];
  for (const entry of root.entry) {
    if (!Array.isArray(entry?.changes)) continue;
    for (const change of entry.changes) {
      const messages = change?.value?.messages;
      if (!Array.isArray(messages)) continue;
      for (const rawMsg of messages) {
        if (!rawMsg || typeof rawMsg !== 'object') continue;
        const msg = rawMsg as {
          id?: unknown;
          from?: unknown;
          type?: unknown;
          text?: { body?: unknown };
        };
        if (msg.type !== 'text') continue;
        const waMessageId = typeof msg.id === 'string' ? msg.id.trim() : '';
        const fromPhoneRaw = typeof msg.from === 'string' ? msg.from.trim() : '';
        const body = typeof msg.text?.body === 'string' ? msg.text.body.trim() : '';
        if (!waMessageId || !fromPhoneRaw || !body) continue;
        extracted.push({
          waMessageId,
          fromPhoneRaw,
          fromPhoneE164: normalizeIncomingWebhookPhone(fromPhoneRaw),
          text: body,
        });
      }
    }
  }
  return extracted;
}
