import {exportEncryptionKey, importEncryptionKey} from '@lib/passcode/keyStore';
import {b64, getFaceIdRecord, saveFaceIdRecord, sealBytes, unb64, unsealBytes} from '@lib/secretMode';

/**
 * Face ID / Touch ID through a passkey with the PRF extension (Safari 18+): the passkey gives back the same 32 secret
 * bytes for the same salt only after the user is verified, and those bytes seal a copy of the storage key.
 * It opens the main view only: the hidden chats stay behind their own code.
 */

type PrfResults = {results?: {first?: ArrayBuffer}, enabled?: boolean};

function getPrf(credential: Credential): PrfResults {
  return ((credential as PublicKeyCredential)?.getClientExtensionResults() as any)?.prf;
}

async function prfKey(bytes: ArrayBuffer) {
  return crypto.subtle.importKey('raw', bytes, {name: 'AES-GCM'}, false, ['encrypt', 'decrypt']);
}

async function evaluate(credentialId: Uint8Array, salt: Uint8Array) {
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{id: credentialId as BufferSource, type: 'public-key'}],
      userVerification: 'required',
      timeout: 60000,
      extensions: {prf: {eval: {first: salt as BufferSource}}} as AuthenticationExtensionsClientInputs
    }
  });

  return getPrf(credential)?.results?.first;
}

export function isFaceIdSupported() {
  return typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;
}

export async function canUseFaceId() {
  return isFaceIdSupported() && !!getFaceIdRecord();
}

export async function enrollFaceId(encryptionKey: CryptoKey) {
  if(!isFaceIdSupported()) throw new Error('NOT_SUPPORTED');

  const salt = crypto.getRandomValues(new Uint8Array(32));
  const credential = await navigator.credentials.create({
    publicKey: {
      rp: {name: 'Telegram'},
      user: {id: crypto.getRandomValues(new Uint8Array(16)), name: 'Telegram', displayName: 'Telegram'},
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [{type: 'public-key', alg: -7}, {type: 'public-key', alg: -257}],
      authenticatorSelection: {authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred'},
      timeout: 60000,
      extensions: {prf: {eval: {first: salt}}} as AuthenticationExtensionsClientInputs
    }
  }) as PublicKeyCredential;

  if(!credential) throw new Error('CANCELED');
  const credentialId = new Uint8Array(credential.rawId);

  // Safari hands the PRF result on create only sometimes: asked for again, it always does where PRF is supported
  let secret = getPrf(credential)?.results?.first;
  secret ??= await evaluate(credentialId, salt);
  if(!secret) throw new Error('PRF_NOT_SUPPORTED');

  const sealed = await sealBytes(await prfKey(secret), await exportEncryptionKey(encryptionKey));
  saveFaceIdRecord({credentialId: b64(credentialId), salt: b64(salt), iv: sealed.iv, wk: sealed.data});
}

export function disableFaceId() {
  saveFaceIdRecord(undefined);
}

export async function unlockKeyWithFaceId() {
  const record = getFaceIdRecord();
  if(!record) return;

  const secret = await evaluate(unb64(record.credentialId), unb64(record.salt));
  if(!secret) return;

  const keyBytes = await unsealBytes(await prfKey(secret), {iv: record.iv, data: record.wk});
  return importEncryptionKey(keyBytes);
}
