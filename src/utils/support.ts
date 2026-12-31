export const WHATSAPP_SUPPORT_NUMBER = '+923392627628';
export const WHATSAPP_SUPPORT_DIGITS = '923392627628';
export const WHATSAPP_SUPPORT_DISPLAY = '+92 339 2627628';
export const DEFAULT_WHATSAPP_SUPPORT_MESSAGE =
  'Assalam-o-Alaikum EduNex Support, I need assistance.';

/**
 * Builds the official https://wa.me link for EduNex WhatsApp support (+923392627628).
 */
export function buildSupportWhatsAppUrl(message?: string): string {
  const baseUrl = `https://wa.me/${WHATSAPP_SUPPORT_DIGITS}`;
  const trimmed = (
    message === undefined ? DEFAULT_WHATSAPP_SUPPORT_MESSAGE : message
  ).trim();
  if (!trimmed) return baseUrl;
  return `${baseUrl}?text=${encodeURIComponent(trimmed)}`;
}
