// Getting a file's bytes: a File from the picker or a drop, a web address, or a local file:// address.
import { baseName } from './formats.js';

export class FileAccessError extends Error {}

// { name, bytes, size } for a dropped or chosen File
export async function readFile(file, onProgress) {
  onProgress?.(0);
  const bytes = new Uint8Array(await file.arrayBuffer());
  onProgress?.(1);
  return { name: file.name, bytes, size: file.size };
}

// { name, bytes, size } for an address; a "#name=" suffix gives the file name when the address has none
export async function readUrl(src, onProgress) {
  const hashName = /#name=([^&]+)/.exec(src)?.[1];
  const url = src.replace(/#name=.*$/, '');
  const name = hashName ? decodeURIComponent(hashName) : baseName(url);
  const bytes = url.startsWith('file:') ? await readLocal(url, onProgress) : await readRemote(url, onProgress);
  return { name, bytes, size: bytes.byteLength, url };
}

async function readRemote(url, onProgress) {
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw new Error("Couldn't download the file. Check the address and your connection, then try again.");
  }
  if (!res.ok) throw new Error(`The server answered ${res.status} ${res.statusText || ''} for this file.`.replace('  ', ' '));
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !total) return new Uint8Array(await res.arrayBuffer());
  const out = new Uint8Array(total);
  const reader = res.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > out.length) {   // the server sent more than it said: fall back to growing
      const bigger = new Uint8Array(Math.max(out.length * 2, got + value.length));
      bigger.set(out.subarray(0, got));
      return finishGrowing(bigger, got, value, reader, onProgress);
    }
    out.set(value, got);
    got += value.length;
    onProgress?.(got / total);
  }
  return got === total ? out : out.slice(0, got);
}

async function finishGrowing(buf, got, value, reader, onProgress) {
  buf.set(value, got); got += value.length;
  for (;;) {
    const r = await reader.read();
    if (r.done) return buf.slice(0, got);
    if (got + r.value.length > buf.length) { const b = new Uint8Array(buf.length * 2); b.set(buf.subarray(0, got)); buf = b; }
    buf.set(r.value, got); got += r.value.length;
    onProgress?.(NaN);
  }
}

// file:// addresses can only be read by the extension after "Allow access to file URLs" is on. fetch() refuses the
// file scheme, so this uses XMLHttpRequest, which extension pages may use for it.
async function readLocal(url, onProgress) {
  const allowed = await globalThis.chrome?.extension?.isAllowedFileSchemeAccess?.();
  if (allowed === false) throw new FileAccessError('file access off');
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url);
    xhr.responseType = 'arraybuffer';
    xhr.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => (xhr.response && xhr.response.byteLength ? resolve(new Uint8Array(xhr.response)) : reject(new Error("Couldn't read this file. It may have been moved or deleted.")));
    xhr.onerror = () => reject(allowed ? new Error("Couldn't read this file. It may have been moved or deleted.") : new FileAccessError('file access off'));
    xhr.send();
  });
}
