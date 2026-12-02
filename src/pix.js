// Pix direto: gera o "Pix Copia e Cola" (BR Code, padrão do Banco Central) e o QR Code
// com a SUA chave Pix, sem intermediário e sem taxa.
import qrcode from 'qrcode-generator';
import { HttpError } from './util.js';

const tlv = (id, value) => `${id}${String(value.length).padStart(2, '0')}${value}`;

// CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF), exigido pelo BR Code
export function crc16(str) {
  let crc = 0xffff;
  const bytes = new TextEncoder().encode(str);
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

// Remove acentos e símbolos (o BR Code aceita só caracteres simples)
const plain = (s, max) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 .\-]/g, '')
    .trim()
    .toUpperCase()
    .slice(0, max);

export function normalizePixKey(raw) {
  const k = String(raw || '').trim();
  if (!k) return '';
  if (k.includes('@')) return k.toLowerCase(); // e-mail
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)) return k.toLowerCase(); // chave aleatória
  if (k.startsWith('+')) return '+' + k.replace(/\D/g, ''); // telefone já com +55
  return k.replace(/\D/g, ''); // CPF ou CNPJ (só números)
}

export function pixConfig(env) {
  const key = normalizePixKey(env.PIX_KEY);
  const name = plain(env.PIX_MERCHANT_NAME, 25);
  const city = plain(env.PIX_MERCHANT_CITY, 15);
  if (!key || !name || !city) {
    throw new HttpError(500, 'Pix direto não configurado: preencha PIX_KEY, PIX_MERCHANT_NAME e PIX_MERCHANT_CITY.');
  }
  return { key, name, city };
}

export function buildPixPayload({ key, name, city, amount, txid, description }) {
  const merchantAccount =
    tlv('00', 'br.gov.bcb.pix') + tlv('01', key) + (description ? tlv('02', plain(description, 40)) : '');
  const tx = String(txid || '***').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const payload =
    tlv('00', '01') +
    tlv('26', merchantAccount) +
    tlv('52', '0000') +
    tlv('53', '986') +
    (amount ? tlv('54', Number(amount).toFixed(2)) : '') +
    tlv('58', 'BR') +
    tlv('59', name) +
    tlv('60', city) +
    tlv('62', tlv('05', tx)) +
    '6304';
  return payload + crc16(payload);
}

export function qrSvgDataUrl(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const svg = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}
