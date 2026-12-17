import {createRoot, createSignal} from 'solid-js';
import bytesCmpConstTime from '@helpers/bytes/bytesCmpConstTime';
import bytesToBase64 from '@helpers/bytes/bytesToBase64';
import base64ToBytes from '@helpers/string/base64ToBytes';
import {SALT_LENGTH} from '@lib/passcode/constants';
import {exportEncryptionKey, importEncryptionKey} from '@lib/passcode/keyStore';
import {deriveEncryptionKey, hashPasscode} from '@lib/passcode/utils';

/**
 * hidden - opens the app with only the hidden chats shown;
 * logout - ends every other session, then this one;
 * wipe - deletes the account, then ends every session left.
 * Each code holds its own copy of the passcode's storage key, sealed under the code, so any of them can unlock the
 * encrypted storage without the main passcode. They are bound to that key: a new main passcode drops them.
 */
export type SecretCodeKind = 'hidden' | 'logout' | 'wipe';
export const SECRET_CODE_KINDS: SecretCodeKind[] = ['hidden', 'logout', 'wipe'];

type SealedData = {iv: string, data: string};
type StoredCode = {vs: string, vh: string, ws: string, iv: string, wk: string, pw?: SealedData};
type Stored = {
  codes?: Partial<Record<SecretCodeKind, StoredCode>>,
  hidden?: SealedData,
  faceId?: {credentialId: string, salt: string, iv: string, wk: string}
};

const STORAGE_KEY = 'tweb-secret-mode';

const b64 = (bytes: Uint8Array | ArrayBuffer) => bytesToBase64(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
const unb64 = (str: string) => base64ToBytes(str) as Uint8Array;

function read(): Stored {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch{
    return {};
  }
}

function write(stored: Stored) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch{}
}

async function seal(key: CryptoKey, bytes: Uint8Array): Promise<SealedData> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv: iv as BufferSource}, key, bytes as BufferSource);
  return {iv: b64(iv), data: b64(data)};
}

async function unseal(key: CryptoKey, sealed: SealedData) {
  const data = await crypto.subtle.decrypt(
    {name: 'AES-GCM', iv: unb64(sealed.iv) as BufferSource},
    key,
    unb64(sealed.data) as BufferSource
  );
  return new Uint8Array(data);
}

const [state, setState] = createRoot(() => createSignal<{showHidden: boolean, hidden: Set<PeerId>}>({
  showHidden: false,
  hidden: new Set()
}));

const listeners = new Set<() => void>();
function notify() {
  listeners.forEach((listener) => listener());
}

export function onSecretViewChange(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSecretModeState() {
  return state;
}

export function isPeerHiddenNow(peerId: PeerId) {
  const {showHidden, hidden} = state();
  return !showHidden && hidden.has(peerId);
}

/** The main code shows every chat but the hidden ones, the hidden chats' code only the hidden ones */
export function isPeerOutOfView(peerId: PeerId) {
  const {showHidden, hidden} = state();
  return showHidden !== hidden.has(peerId);
}

export function getHiddenPeerIds(): ReadonlySet<PeerId> {
  return state().hidden;
}

export function isPeerHidden(peerId: PeerId) {
  return state().hidden.has(peerId);
}

export function isShowingHidden() {
  return state().showHidden;
}

export function hasSecretCode(kind: SecretCodeKind) {
  return !!read().codes?.[kind];
}

/**
 * The wipe code may keep the cloud password, sealed under the code like the storage key: deleting an account that
 * has one takes the password, and without it Telegram only queues the deletion for a week
 */
export async function setSecretCode(kind: SecretCodeKind, code: string, encryptionKey: CryptoKey, cloudPassword?: string) {
  const vs = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const ws = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const vh = await hashPasscode(code, vs);
  const wrapKey = await deriveEncryptionKey(code, ws);
  code = '';
  const sealed = await seal(wrapKey, await exportEncryptionKey(encryptionKey));
  const pw = cloudPassword ? await seal(wrapKey, new TextEncoder().encode(cloudPassword)) : undefined;
  cloudPassword = '';

  const stored = read();
  (stored.codes ??= {})[kind] = {vs: b64(vs), vh: b64(vh), ws: b64(ws), iv: sealed.iv, wk: sealed.data, pw};
  write(stored);
}

export function hasSealedCloudPassword(kind: SecretCodeKind) {
  return !!read().codes?.[kind]?.pw;
}

export function removeSecretCode(kind: SecretCodeKind) {
  const stored = read();
  if(stored.codes) delete stored.codes[kind];
  write(stored);
}

/** Every stored code is checked, whichever matches, so the time taken does not tell which one it was */
export async function matchSecretCode(code: string): Promise<{kind: SecretCodeKind, encryptionKey: CryptoKey, cloudPassword?: string}> {
  const codes = read().codes || {};
  let matched: SecretCodeKind;
  for(const kind of SECRET_CODE_KINDS) {
    const stored = codes[kind];
    if(!stored) continue;
    const hash = await hashPasscode(code, unb64(stored.vs));
    if(bytesCmpConstTime(hash, unb64(stored.vh)) && !matched) {
      matched = kind;
    }
  }

  if(!matched) return;

  const stored = codes[matched];
  const wrapKey = await deriveEncryptionKey(code, unb64(stored.ws));
  code = '';
  const keyBytes = await unseal(wrapKey, {iv: stored.iv, data: stored.wk});
  const cloudPassword = stored.pw ? new TextDecoder().decode(await unseal(wrapKey, stored.pw)) : undefined;
  return {kind: matched, encryptionKey: await importEncryptionKey(keyBytes), cloudPassword};
}

async function loadHidden(encryptionKey: CryptoKey) {
  const sealed = read().hidden;
  if(!sealed || !encryptionKey) return new Set<PeerId>();
  try {
    const bytes = await unseal(encryptionKey, sealed);
    return new Set<PeerId>(JSON.parse(new TextDecoder().decode(bytes)).map((id: number) => id.toPeerId()));
  } catch{
    return new Set<PeerId>();
  }
}

async function saveHidden(encryptionKey: CryptoKey, hidden: Set<PeerId>) {
  const stored = read();
  stored.hidden = await seal(encryptionKey, new TextEncoder().encode(JSON.stringify([...hidden])));
  write(stored);
}

/** Called once the storage is open, with what the code entered opens */
export async function applySecretView(encryptionKey: CryptoKey, showHidden: boolean) {
  const hidden = await loadHidden(encryptionKey);
  const prev = state();
  setState({showHidden, hidden});
  if(prev.showHidden !== showHidden || prev.hidden.size !== hidden.size) notify();
}

export async function setPeerHidden(encryptionKey: CryptoKey, peerId: PeerId, hide: boolean) {
  const hidden = new Set(state().hidden);
  if(hide) hidden.add(peerId);
  else hidden.delete(peerId);
  await saveHidden(encryptionKey, hidden);
  setState({...state(), hidden});
  notify();
}

/** The main passcode changed: the hidden chats go under the new key, the codes bound to the old one go */
export async function rekeySecretMode(newEncryptionKey: CryptoKey) {
  const stored = read();
  delete stored.codes;
  delete stored.faceId;
  write(stored);
  await saveHidden(newEncryptionKey, state().hidden);
}

export function clearSecretMode() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch{}
  setState({showHidden: false, hidden: new Set<PeerId>()});
  notify();
}

export function getFaceIdRecord() {
  return read().faceId;
}

export function saveFaceIdRecord(record: Stored['faceId']) {
  const stored = read();
  if(record) stored.faceId = record;
  else delete stored.faceId;
  write(stored);
}

export {seal as sealBytes, unseal as unsealBytes, b64, unb64};

/** Chat-list rows only: topics, saved dialogs and monoforum threads carry their chat's peerId too */
export function isDialogOutOfView(dialog: {_?: string, peerId?: PeerId}) {
  return dialog?._ === 'dialog' && isPeerOutOfView(dialog.peerId);
}
