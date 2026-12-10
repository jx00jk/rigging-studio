// Minimal Arabic / English UI strings. Arabic is the default (RTL).

const STRINGS = {
  ar: {
    appName: 'RIGGING STUDIO',
    import: 'استيراد',
    sample: 'تجربة بنموذج جاهز',
    sampleHuman: 'نموذج بشري بلا هيكل',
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
    engineFailed: 'تعذر تحميل محرك ثلاثي الأبعاد (Three.js). أعد تحميل الصفحة، وإن تكرر الخطأ فأرسل نص الرسالة كما تظهر.',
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
    sampleHuman: 'Human model (no rig)',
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
    engineFailed: 'Could not load the 3D engine (Three.js). Reload the page; if it keeps happening, send the message text as shown.',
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

// ---------- armature engine strings (phase 2) ----------
Object.assign(STRINGS.ar, {
  tabArmature: 'الهيكل',
  arm: {
    mode: { object: 'عرض', edit: 'تحرير', pose: 'وضعية' },
    add: 'إضافة عظمة',
    cancelPlace: 'إلغاء الإضافة',
    undo: 'تراجع',
    redo: 'إعادة',
    newArm: 'جديد',
    delArm: 'حذف',
    armName: 'اسم الهيكل',
    empty: 'لا يوجد هيكل عظمي بعد. اضغط «إضافة عظمة» لبدء أول هيكل.',
    hierarchy: 'التسلسل الهرمي',
    noBones: 'لا توجد عظام بعد',
    boneName: 'اسم العظمة',
    boneLength: 'الطول',
    parent: 'الأب',
    noParent: 'بدون أب',
    child: 'عظمة فرعية',
    dup: 'نسخ',
    mirror: 'مرآة (X)',
    del: 'حذف',
    delRec: 'حذف مع الفروع',
    move: 'نقل (0.05)',
    rotate: 'تدوير (15°)',
    poseTitle: 'الوضعية (درجات)',
    resetPose: 'إعادة الوضعية',
    showPoseNumbers: 'الحقول الرقمية للوضعية',
    gizmo: 'gizmo',
    multiSelect: 'تحديد متعدد',
    roll: 'اللف (درجة)',
    spaceLabel: 'المحاذاة',
    spaceBone: 'العظمة',
    spaceParent: 'الأب',
    spaceWorld: 'العالم',
    sizeLabel: 'الحجم',
    sizeSmall: 'صغير',
    sizeMedium: 'متوسط',
    sizeLarge: 'كبير',
    pivotLabel: 'المحور',
    pivotMiddle: 'المنتصف',
    pivotHead: 'الرأس',
    pivotTail: 'الذيل',
    showLabels: 'أسماء العظام',
    showAxes: 'المحاور',
    info: { world: 'عالمي', local: 'محلي (بالنسبة للأب)' },
    hint: {
      object: 'اضغط «عرض» للتبديل إلى «تحرير»',
      edit: 'اضغط جسم العظمة لتظهر الأداة: الأسهم للنقل، والأقواس للتدوير، والبرتقالية للتكبير. طرفا العظمة يغيّران شكلها.',
      pose: 'اضغط جسم العظمة لتظهر الأداة'
    },
    status: {
      pickHead: 'اضغط على سطح المجسم لتحديد نقطة بداية العظمة',
      pickTail: 'اضغط على سطح المجسم لتحديد نقطة النهاية',
      noSurface: 'لم تُلمس سطح المجسم، حاول مرة أخرى',
      tooShort: 'نقطة النهاية قريبة جداً من البداية',
      placed: 'تمت إضافة العظمة'
    },
    err: {
      zeroLength: 'العظمة قصيرة جداً',
      cycle: 'لا يمكن جعل العظمة أباً لأحد أسلافها',
      exists: 'الاسم موجود مسبقاً',
      dupName: 'الاسم مستخدم',
      generic: 'تعذرت العملية'
    },
    defaultBone: 'Bone',
    defaultArm: 'Armature',
    armCreated: 'تم إنشاء هيكل جديد',
    armDeleted: 'تم حذف الهيكل',
    confirmDeleteArm: 'حذف هذا الهيكل وكل عظامه؟',
    mirrored: 'تم إنشاء العظمة المقابلة',
    boneDeleted: 'تم حذف العظمة',
    confirmDeleteRec: 'حذف هذه العظمة وكل فروعها؟',
    poseReset: 'أُعيدت الوضعية إلى الوضع الأصلي',
  }
});

Object.assign(STRINGS.en, {
  tabArmature: 'Armature',
  arm: {
    mode: { object: 'View', edit: 'Edit', pose: 'Pose' },
    add: 'Add bone',
    cancelPlace: 'Cancel',
    undo: 'Undo',
    redo: 'Redo',
    newArm: 'New',
    delArm: 'Delete',
    armName: 'Armature name',
    empty: 'No armature yet. Tap “Add bone” to start the first one.',
    hierarchy: 'Hierarchy',
    noBones: 'No bones yet',
    boneName: 'Bone name',
    boneLength: 'Length',
    parent: 'Parent',
    noParent: 'No parent',
    child: 'Child bone',
    dup: 'Duplicate',
    mirror: 'Mirror (X)',
    del: 'Delete',
    delRec: 'Delete with children',
    move: 'Move (0.05)',
    rotate: 'Rotate (15°)',
    poseTitle: 'Pose (degrees)',
    resetPose: 'Reset pose',
    showPoseNumbers: 'Numeric pose fields',
    gizmo: 'gizmo',
    multiSelect: 'Multi-select',
    roll: 'Roll (degrees)',
    spaceLabel: 'Space',
    spaceBone: 'Bone',
    spaceParent: 'Parent',
    spaceWorld: 'World',
    sizeLabel: 'Size',
    sizeSmall: 'Small',
    sizeMedium: 'Medium',
    sizeLarge: 'Large',
    pivotLabel: 'Pivot',
    pivotMiddle: 'Middle',
    pivotHead: 'Head',
    pivotTail: 'Tail',
    showLabels: 'Bone names',
    showAxes: 'Axes',
    info: { world: 'World', local: 'Local (to parent)' },
    hint: {
      object: 'Tap “View” to switch to “Edit”',
      edit: 'Tap the bone body to show the gizmo: arrows move, arcs rotate, orange ring scales. The ends reshape the bone.',
      pose: 'Tap the bone body to show the gizmo'
    },
    status: {
      pickHead: 'Tap the model surface to set the bone start',
      pickTail: 'Tap the model surface to set the bone end',
      noSurface: 'Missed the model, try again on its surface',
      tooShort: 'End point is too close to the start',
      placed: 'Bone added'
    },
    err: {
      zeroLength: 'Bone is too short',
      cycle: 'A bone cannot be a parent of its own ancestor',
      exists: 'Name already exists',
      dupName: 'Name already in use',
      generic: 'Operation failed'
    },
    defaultBone: 'Bone',
    defaultArm: 'Armature',
    armCreated: 'New armature created',
    armDeleted: 'Armature deleted',
    confirmDeleteArm: 'Delete this armature and all its bones?',
    mirrored: 'Mirrored bone created',
    boneDeleted: 'Bone deleted',
    confirmDeleteRec: 'Delete this bone and all its children?',
    poseReset: 'Pose reset to rest position',
  }
});

Object.assign(STRINGS.ar, {
  skin: {
    title: 'الربط والأوزان',
    bind: 'ربط المجسم بالهيكل',
    auto: 'أوزان تلقائية',
    paint: 'رسم الأوزان',
    view: 'عرض التدرج',
    add: 'إضافة',
    sub: 'طرح',
    replace: 'استبدال',
    brushMode: 'الوضع',
    size: 'الحجم',
    strength: 'القوة',
    soft: 'النعومة',
    lock: 'قفل مجموعة هذه العظمة',
    norm: 'تطبيع',
    smooth: 'تنعيم',
    mirror: 'مرآة',
    clear: 'حذف وزن العظمة',
    undo: 'تراجع الأوزان',
    export: 'تصدير GLB',
    bound: 'مربوط',
    notBound: 'غير مربوط بعد: اضغط «ربط المجسم بالهيكل»',
    vertices: 'رأس',
    needModelAndArm: 'افتح مجسمًا وأنشئ هيكلًا أولًا',
    bindPosed: 'لا يمكن الربط والشخصية في وضعية غير محايدة. أعد العظام إلى وضعها الأصلي أولاً.',
    selectBone: 'حدّد عظمة أولًا',
    autoDone: 'تم حساب الأوزان تلقائيًا',
    normDone: 'تم التطبيع',
    smoothDone: 'تم التنعيم',
    mirrorDone: 'تم نسخ الأوزان بالمرآة',
    clearDone: 'تم حذف وزن العظمة',
    nothingToUndo: 'لا شيء للتراجع',
    paintOn: 'وضع الرسم مفعّل: ارسم بإصبع واحد على المجسم',
    paintOff: 'تم إيقاف وضع الرسم',
    exported: 'تم تصدير الملف',
    error: 'خطأ'
  }
});

Object.assign(STRINGS.en, {
  skin: {
    title: 'Binding & weights',
    bind: 'Bind model to armature',
    auto: 'Automatic weights',
    paint: 'Weight paint',
    view: 'Show gradient',
    add: 'Add',
    sub: 'Subtract',
    replace: 'Replace',
    brushMode: 'Mode',
    size: 'Size',
    strength: 'Strength',
    soft: 'Softness',
    lock: 'Lock this bone’s group',
    norm: 'Normalize',
    smooth: 'Smooth',
    mirror: 'Mirror',
    clear: 'Clear bone weight',
    undo: 'Undo weights',
    export: 'Export GLB',
    bound: 'Bound',
    notBound: 'Not bound yet: tap “Bind model to armature”',
    vertices: 'vertices',
    needModelAndArm: 'Open a model and create an armature first',

    bindPosed: 'Cannot bind while the character is posed. Return the bones to their rest pose first.',
    selectBone: 'Select a bone first',
    autoDone: 'Automatic weights computed',
    normDone: 'Normalized',
    smoothDone: 'Smoothed',
    mirrorDone: 'Weights mirrored',
    clearDone: 'Bone weight cleared',
    nothingToUndo: 'Nothing to undo',
    paintOn: 'Paint mode on: paint with one finger on the model',
    paintOff: 'Paint mode off',
    exported: 'File exported',
    error: 'Error'
  }
});


// Portable project files (.rigproj)
Object.assign(STRINGS.ar, {
  projExport: 'تصدير المشروع الحالي',
  projImport: 'استيراد مشروع',
  projExported: 'تم تجهيز ملف المشروع للتنزيل',
  projImported: 'تم استيراد المشروع مع العظام والأوزان',
  projNoCurrent: 'افتح مشروعاً أولاً ثم صدّره',
  projErr_badJson: 'الملف ليس JSON صالحاً',
  projErr_notProject: 'هذا الملف ليس مشروع Rigging Studio',
  projErr_newerVersion: 'صيغة المشروع أحدث من هذا الإصدار من التطبيق',
  projErr_noModel: 'ملف المشروع لا يحتوي على نموذج',
  projErr_notGlb: 'تعذر حفظ البيانات داخل هذا الملف',
  projImportFailed: 'تعذر استيراد المشروع'
});
Object.assign(STRINGS.en, {
  projExport: 'Export current project',
  projImport: 'Import project',
  projExported: 'Project file ready to download',
  projImported: 'Project imported with bones and weights',
  projNoCurrent: 'Open a project first, then export it',
  projErr_badJson: 'The file is not valid JSON',
  projErr_notProject: 'This is not a Rigging Studio project file',
  projErr_newerVersion: 'This project was made by a newer version of the app',
  projErr_noModel: 'The project file contains no model',
  projErr_notGlb: 'Could not embed the project data in this file',
  projImportFailed: 'Could not import the project'
});
