// Minimal Arabic / English UI strings. Arabic is the default (RTL).

const STRINGS = {
  ar: {
    appName: 'RIGGING STUDIO',
    import: 'استيراد',
    sample: 'تجربة بنموذج جاهز',
    resetCam: 'الكاميرا',
    remove: 'إزالة',
    panel: 'اللوحة',
    tabInfo: 'المعلومات',
    tabProjects: 'المشاريع',
    emptyTitle: 'لا يوجد نموذج مفتوح',
    emptyBody: 'اضغط «استيراد» واختر ملف GLB أو glTF أو OBJ من هاتفك.',
    noFile: 'لا يوجد ملف مفتوح',
    loading: 'جارٍ تحميل النموذج…',
    imported: 'تم استيراد النموذج',
    sampleLoaded: 'تم تحميل النموذج التجريبي',
    removed: 'تمت إزالة النموذج من المشهد',
    noProjects: 'لا توجد مشاريع بعد',
    open: 'فتح',
    delete: 'حذف',
    confirmDelete: 'حذف هذا المشروع نهائياً من هذا الجهاز؟',
    deleted: 'تم حذف المشروع',
    engineFailed: 'تعذر تحميل محرك ثلاثي الأبعاد (Three.js). شغّل workflow «Vendor Three.js» في GitHub مرة واحدة، ثم أعد تحميل الصفحة.',
    webglFailed: 'هذا المتصفح لا يدعم WebGL.',
    unknownError: 'حدث خطأ غير متوقع أثناء الاستيراد.',
    statsLabels: {
      meshes: 'المجسمات',
      vertices: 'الرؤوس',
      triangles: 'المثلثات',
      materials: 'الخامات',
      textures: 'الصور',
      bones: 'العظام',
      skinnedMeshes: 'مجسمات مربوطة',
      animations: 'الحركات',
      objects: 'العناصر',
      fps: 'FPS',
      memory: 'الذاكرة (MB)'
    },
    errors: {
      unsupported: 'صيغة الملف غير مدعومة. الصيغ المدعومة: GLB وglTF وOBJ.',
      badJson: 'ملف glTF غير صالح (JSON تالف).',
      externalGltf: 'ملف glTF يعتمد على ملفات خارجية (.bin أو صور منفصلة). ادمجها في ملف GLB واحد ثم استوردها.',
      parseFailed: 'تعذر قراءة الملف. تأكد من أنه سليم.'
    }
  },
  en: {
    appName: 'RIGGING STUDIO',
    import: 'Import',
    sample: 'Try a sample model',
    resetCam: 'Camera',
    remove: 'Remove',
    panel: 'Panel',
    tabInfo: 'Info',
    tabProjects: 'Projects',
    emptyTitle: 'No model open',
    emptyBody: 'Tap “Import” and pick a GLB, glTF or OBJ file from your phone.',
    noFile: 'No file open',
    loading: 'Loading model…',
    imported: 'Model imported',
    sampleLoaded: 'Sample model loaded',
    removed: 'Model removed from the scene',
    noProjects: 'No projects yet',
    open: 'Open',
    delete: 'Delete',
    confirmDelete: 'Permanently delete this project from this device?',
    deleted: 'Project deleted',
    engineFailed: 'Could not load the 3D engine (Three.js). Run the “Vendor Three.js” workflow on GitHub once, then reload the page.',
    webglFailed: 'This browser does not support WebGL.',
    unknownError: 'An unexpected error occurred while importing.',
    statsLabels: {
      meshes: 'Meshes',
      vertices: 'Vertices',
      triangles: 'Triangles',
      materials: 'Materials',
      textures: 'Textures',
      bones: 'Bones',
      skinnedMeshes: 'Skinned meshes',
      animations: 'Animations',
      objects: 'Objects',
      fps: 'FPS',
      memory: 'Memory (MB)'
    },
    errors: {
      unsupported: 'Unsupported file type. Supported: GLB, glTF, OBJ.',
      badJson: 'Invalid glTF file (corrupt JSON).',
      externalGltf: 'This glTF references external files (.bin or separate images). Merge it into a single GLB first.',
      parseFailed: 'Could not read the file. Make sure it is valid.'
    }
  }
};

let lang = localStorage.getItem('rs.lang') === 'en' ? 'en' : 'ar';

export function getLang() { return lang; }

export function t(key) {
  const parts = key.split('.');
  let v = STRINGS[lang];
  for (const p of parts) v = v?.[p];
  if (v == null) {
    // fall back to Arabic, then to the key itself
    let fb = STRINGS.ar;
    for (const p of parts) fb = fb?.[p];
    return typeof fb === 'string' ? fb : key;
  }
  return v;
}

export function setLang(next) {
  lang = next === 'en' ? 'en' : 'ar';
  localStorage.setItem('rs.lang', lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  applyI18n(document);
}

export function applyI18n(root) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
}
