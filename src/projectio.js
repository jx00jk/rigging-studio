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
