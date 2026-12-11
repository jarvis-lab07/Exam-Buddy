/**
 * Web Crypto AES-256-GCM helper for encrypting BYOK API keys at rest in browser storage.
 */

const MASTER_KEY_STORAGE = 'exambuddy_vault_mk_v1';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getOrCreateAes256Key(): Promise<CryptoKey | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  try {
    let rawKeyB64 = localStorage.getItem(MASTER_KEY_STORAGE);
    if (!rawKeyB64) {
      const randomBytes = new Uint8Array(32);
      window.crypto.getRandomValues(randomBytes);
      rawKeyB64 = toBase64(randomBytes);
      localStorage.setItem(MASTER_KEY_STORAGE, rawKeyB64);
    }
    const rawKey = fromBase64(rawKeyB64);
    return await window.crypto.subtle.importKey(
      'raw',
      rawKey.buffer as ArrayBuffer,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  } catch {
    return null;
  }
}

export async function encryptApiKeysAes256(keys: string[]): Promise<string> {
  const payload = JSON.stringify(keys);
  const cryptoKey = await getOrCreateAes256Key();
  if (!cryptoKey) {
    return `plain_v1:${btoa(unescape(encodeURIComponent(payload)))}`;
  }

  const iv = new Uint8Array(12);
  window.crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(payload);
  const cipherBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    encoded
  );
  return `aes256_v1:${toBase64(iv)}:${toBase64(new Uint8Array(cipherBuffer))}`;
}

export async function decryptApiKeysAes256(storedValue: string): Promise<string[]> {
  if (!storedValue) return [];

  if (storedValue.startsWith('plain_v1:')) {
    try {
      const json = decodeURIComponent(escape(atob(storedValue.slice('plain_v1:'.length))));
      const parsed = JSON.parse(json);
      return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  if (storedValue.startsWith('aes256_v1:')) {
    const parts = storedValue.split(':');
    if (parts.length !== 3) return [];
    const cryptoKey = await getOrCreateAes256Key();
    if (!cryptoKey) return [];
    try {
      const iv = fromBase64(parts[1]);
      const cipherBytes = fromBase64(parts[2]);
      const plainBuffer = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
        cryptoKey,
        cipherBytes.buffer as ArrayBuffer
      );
      const json = new TextDecoder().decode(plainBuffer);
      const parsed = JSON.parse(json);
      return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  return [];
}
