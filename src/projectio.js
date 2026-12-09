// Portable project files (.rigproj): one JSON file holding the original model,
// its armatures (bones, poses) and the skin weights. Lets a project be backed up,
// moved to another device, or restored after the browser data was cleared.

export const PROJECT_FORMAT = 'rigging-studio-project';
export const PROJECT_VERSION = 1;

export class ProjectFileError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function base64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function buildProjectPayload({ name, fileName, fileType = '', cameraState = null, armatures = null, skin = null, modelBytes }) {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    exportedAt: new Date().toISOString(),
    name,
    fileName,
    fileType,
    cameraState,
    armatures,
    skin,
    model: bytesToBase64(modelBytes)
  };
}

// Parses and checks a project file's text. Returns the payload with `modelBytes` decoded.
export function parseProjectPayload(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ProjectFileError('badJson');
  }
  if (!data || data.format !== PROJECT_FORMAT) throw new ProjectFileError('notProject');
  if (typeof data.version !== 'number' || data.version > PROJECT_VERSION) throw new ProjectFileError('newerVersion');
  if (typeof data.model !== 'string' || !data.model) throw new ProjectFileError('noModel');
  return { ...data, modelBytes: base64ToBytes(data.model) };
}

// A file name that is safe on Android and desktop (letters, digits, spaces, _ and -).
export function safeFileBase(name) {
  return String(name || 'project').replace(/[^\p{L}\p{N} _-]+/gu, '_').trim() || 'project';
}

// ---------- project data embedded in a GLB ----------
// The app's armature and skin data is stored under asset.extras.rigStudio of a standard GLB.
// Other tools ignore unknown extras, so the file still opens as an ordinary model.

const GLB_MAGIC = 0x46546c67;      // 'glTF'
const CHUNK_JSON = 0x4e4f534a;     // 'JSON'
const CHUNK_BIN = 0x004e4942;      // 'BIN\0'
const EXTRAS_KEY = 'rigStudio';

// Splits a GLB into its JSON document and binary chunk. Returns null if the bytes are not a GLB.
export function readGLB(bytes) {
  if (!bytes || bytes.byteLength < 20) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) return null;
  let json = null;
  let bin = null;
  let off = 12;
  while (off + 8 <= bytes.byteLength) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    if (off + 8 + len > bytes.byteLength) return null;
    const data = bytes.subarray(off + 8, off + 8 + len);
    if (type === CHUNK_JSON) {
      try {
        json = JSON.parse(new TextDecoder().decode(data));
      } catch {
        return null;
      }
    } else if (type === CHUNK_BIN) {
      bin = data;
    }
    off += 8 + len;
  }
  return json ? { json, bin } : null;
}

export function writeGLB(json, bin = null) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = bin ? (4 - (bin.length % 4)) % 4 : 0;
  const total = 12 + 8 + jsonBytes.length + jsonPad + (bin ? 8 + bin.length + binPad : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  let off = 12;
  dv.setUint32(off, jsonBytes.length + jsonPad, true);
  dv.setUint32(off + 4, CHUNK_JSON, true);
  out.set(jsonBytes, off + 8);
  out.fill(0x20, off + 8 + jsonBytes.length, off + 8 + jsonBytes.length + jsonPad); // JSON padding is spaces
  off += 8 + jsonBytes.length + jsonPad;
  if (bin) {
    dv.setUint32(off, bin.length + binPad, true);
    dv.setUint32(off + 4, CHUNK_BIN, true);
    out.set(bin, off + 8);
  }
  return out;
}

// Returns a new GLB with the armatures and skin stored in asset.extras.
export function embedProject(glbBytes, { armatures = null, skin = null }) {
  const glb = readGLB(glbBytes);
  if (!glb) throw new ProjectFileError('notGlb');
  const json = glb.json;
  json.asset = {
    ...(json.asset || { version: '2.0' }),
    extras: {
      ...(json.asset?.extras || {}),
      [EXTRAS_KEY]: { format: PROJECT_FORMAT, version: PROJECT_VERSION, armatures, skin }
    }
  };
  return writeGLB(json, glb.bin);
}

// Returns { armatures, skin, modelBytes } when the GLB carries project data, otherwise null.
export function readEmbeddedProject(bytes) {
  const glb = readGLB(bytes);
  const payload = glb?.json?.asset?.extras?.[EXTRAS_KEY];
  if (!payload || payload.format !== PROJECT_FORMAT) return null;
  if (typeof payload.version !== 'number' || payload.version > PROJECT_VERSION) throw new ProjectFileError('newerVersion');
  return { armatures: payload.armatures ?? null, skin: payload.skin ?? null, modelBytes: bytes };
}
