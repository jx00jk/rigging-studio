// Scene statistics. Works on any Object3D-like graph (duck-typed, no three import)
// so it can be unit-tested without a browser.

const TEXTURE_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap',
  'alphaMap', 'bumpMap', 'displacementMap', 'lightMap', 'specularMap',
  'clearcoatMap', 'clearcoatNormalMap', 'sheenColorMap', 'transmissionMap'
];

export function computeStats(root, { animations = 0 } = {}) {
  const stats = {
    objects: 0,
    meshes: 0,
    skinnedMeshes: 0,
    vertices: 0,
    triangles: 0,
    materials: 0,
    textures: 0,
    bones: 0,
    animations
  };

  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const bones = new Set();

  root.traverse((obj) => {
    stats.objects += 1;

    if (obj.isBone) bones.add(obj);

    if (!obj.isMesh) return;
    stats.meshes += 1;

    if (obj.isSkinnedMesh) {
      stats.skinnedMeshes += 1;
      for (const b of obj.skeleton?.bones || []) bones.add(b);
    }

    const geo = obj.geometry;
    if (geo && !geometries.has(geo)) {
      geometries.add(geo);
      const vertexCount = geo.attributes?.position?.count || 0;
      const indexCount = geo.index ? geo.index.count : vertexCount;
      stats.vertices += vertexCount;
      stats.triangles += Math.floor(indexCount / 3);
    }

    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of list) {
      if (!mat || materials.has(mat)) continue;
      materials.add(mat);
      for (const key of TEXTURE_KEYS) {
        if (mat[key]) textures.add(mat[key]);
      }
    }
  });

  stats.materials = materials.size;
  stats.textures = textures.size;
  stats.bones = bones.size;
  return stats;
}
