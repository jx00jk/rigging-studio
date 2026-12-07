// Pure helpers with no third-party dependencies (unit-testable in Node).

export const SUPPORTED_EXTENSIONS = ['glb', 'gltf', 'obj'];

export function getExtension(fileName) {
  const m = /\.([^./\\]+)$/.exec(fileName || '');
  return m ? m[1].toLowerCase() : '';
}

export function isSupported(fileName) {
  return SUPPORTED_EXTENSIONS.includes(getExtension(fileName));
}

export function baseName(fileName) {
  return (fileName || '').replace(/\.[^./\\]+$/, '') || 'Untitled';
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// Returns a list of external URIs referenced by a glTF JSON document.
// A self-contained glTF only uses data: URIs (or none at all).
export function findExternalUris(gltfJson) {
  const refs = [...(gltfJson.buffers || []), ...(gltfJson.images || [])];
  return refs
    .map((r) => r && r.uri)
    .filter((uri) => typeof uri === 'string' && !uri.startsWith('data:'));
}
