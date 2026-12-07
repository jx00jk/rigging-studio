// Model import: GLB, glTF (self-contained) and OBJ.
// Loaded lazily together with viewport.js.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { getExtension, isSupported, findExternalUris } from './fileTypes.js';

export class ImportError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// Returns { object: THREE.Object3D, animations: AnimationClip[], format: string }
export async function parseModelFile(file) {
  const name = file.name || '';
  if (!isSupported(name)) throw new ImportError('unsupported');

  const ext = getExtension(name);
  if (ext === 'obj') return parseObj(file);
  return parseGltf(file, ext);
}

async function parseGltf(file, ext) {
  const loader = new GLTFLoader();

  let data;
  if (ext === 'gltf') {
    const text = await file.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new ImportError('badJson');
    }
    if (findExternalUris(json).length > 0) throw new ImportError('externalGltf');
    data = text;
  } else {
    data = await file.arrayBuffer();
  }

  const gltf = await new Promise((resolve, reject) => {
    loader.parse(data, '', resolve, reject);
  }).catch(() => {
    throw new ImportError('parseFailed');
  });

  return {
    object: gltf.scene,
    animations: gltf.animations || [],
    format: ext.toUpperCase()
  };
}

async function parseObj(file) {
  const text = await file.text();
  let object;
  try {
    object = new OBJLoader().parse(text);
  } catch {
    throw new ImportError('parseFailed');
  }

  // OBJ files here are imported without an MTL file, so give every mesh a
  // neutral PBR material instead of the loader's default Phong material.
  object.traverse((obj) => {
    if (obj.isMesh) {
      obj.material = new THREE.MeshStandardMaterial({
        color: 0xb8c0cc,
        roughness: 0.6,
        metalness: 0.05
      });
    }
  });

  return { object, animations: [], format: 'OBJ' };
}
