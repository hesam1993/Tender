import {
  authMessages,
  playingGoalIds,
  profileMessages,
  availabilityWindowIds,
  type AvailabilityWindow,
  type PlayingGoal,
} from '@tender/contracts';

// Persian product copy. Keep user-facing text out of templates and application logic.
export const messages = {
  sessionSettings: 'نشست‌های فعال',
  sessionDevice: (device: string, browser: string) => `${device} · ${browser}`,
  sessionsHelp:
    'نشست‌های فعال حساب خود را بررسی کنید. نام دستگاه و مرورگر تقریبی است؛ هویت دستگاه را تأیید نمی‌کند.',
  sessionsActivityHelp:
    'زمان فعالیت ثبت‌شده تقریبی است و با تمدید روزانهٔ نشست به‌روز می‌شود؛ زمان دقیق آخرین درخواست نیست.',
  currentSession: 'این نشست',
  otherSessions: 'نشست‌های دیگر',
  noOtherSessions: 'نشست فعال دیگری ندارید.',
  noSessionsOnPage: 'در این صفحه نشست دیگری باقی نمانده است. به صفحهٔ نخست برگردید.',
  sessionsLoading: 'در حال بررسی نشست‌ها…',
  sessionsUnavailable:
    'فهرست نشست‌ها دریافت نشد؛ این پیام به معنی نبود نشست دیگر نیست. دوباره تلاش کنید.',
  sessionsChanged: 'نشست حساب تغییر کرده است. فهرست را دوباره بررسی کنید.',
  sessionsRefresh: 'بررسی دوبارهٔ نشست‌ها',
  sessionsNext: 'صفحهٔ بعد',
  sessionsFirst: 'صفحهٔ نخست',
  revokeSession: 'پایان نشست',
  revokeOtherSessions: 'پایان همهٔ نشست‌های دیگر',
  revokeCurrentSession: 'خروج از این نشست',
  revokeConfirm: 'تأیید پایان نشست',
  revokeOneHelp: 'دسترسی نشست انتخاب‌شده پایان می‌یابد. در این نشست وارد می‌مانید.',
  revokeOthersHelp: 'دسترسی همهٔ نشست‌های دیگر این حساب پایان می‌یابد. در این نشست وارد می‌مانید.',
  revokeCurrentHelp:
    'از این نشست خارج می‌شوید. اگر آفلاین باشید، خروج از سرور تا اتصال دوباره در انتظار می‌ماند.',
  confirm: 'تأیید',
  cancel: 'انصراف',
  revokingSession: 'در حال پایان دادن به نشست…',
  sessionRevoked: 'نشست انتخاب‌شده پایان یافت.',
  otherSessionsRevoked: 'همهٔ نشست‌های دیگر پایان یافتند.',
  sessionRevocationUncertain:
    'نتیجهٔ پایان نشست تأیید نشد؛ ممکن است انجام شده باشد. فهرست را دوباره بررسی کنید. درخواست خودکار تکرار نمی‌شود.',
  sessionActivity: (days: number) =>
    days === 0
      ? 'فعالیت ثبت‌شده: کمتر از یک روز پیش'
      : `فعالیت ثبت‌شده: حدود ${days.toLocaleString('fa-IR')} روز پیش`,
  sessionDeviceNames: {
    android: 'اندروید',
    ios: 'آی‌اواس',
    windows: 'ویندوز',
    macos: 'مک',
    linux: 'لینوکس',
    unknown: 'دستگاه نامشخص',
  },
  sessionBrowserNames: {
    edge: 'اج',
    firefox: 'فایرفاکس',
    chrome: 'کروم',
    safari: 'سافاری',
    unknown: 'مرورگر نامشخص',
  },

  invalidEmail: authMessages.invalidEmail,
  requestLimited: 'درخواست موقتاً محدود شده است.',
  signupFailed: 'درخواست انجام نشد. ایمیل شما حفظ شده است؛ دوباره تلاش کنید.',
  networkFailed: 'ارتباط برقرار نشد. اتصال اینترنت را بررسی و دوباره تلاش کنید.',
  brand: 'تندر',
  signin: 'ورود',
  signOut: 'خروج از حساب',
  signOutPending:
    'برنامه قفل شده است. خروج از سرور در انتظار اتصال است؛ پیش از دسترسی دوباره، خروج تکمیل می‌شود.',
  signOutStorageFailure:
    'برنامه قفل شده است. ذخیره یا خواندن درخواست خروج ممکن نشد؛ اتصال و دسترسی ذخیره‌سازی مرورگر را بررسی و دوباره تلاش کنید. پیش از بستن صفحه، خروج را تکمیل کنید.',
  retrySignOut: 'تلاش دوباره برای خروج',
  signingIn: 'در حال ورود…',
  passwordRequired: 'رمز عبور خود را وارد کنید.',
  invalidCredentials: 'ایمیل یا رمز عبور درست نیست یا ورود به این حساب مجاز نیست.',
  signinVerificationRequired: 'برای ورود، ابتدا ایمیل خود را تأیید کنید.',
  changePassword: 'تغییر رمز عبور',
  currentPassword: 'رمز عبور فعلی',
  changeHelp:
    'رمز فعلی و رمز تازه را وارد کنید. پس از ذخیره، نشست‌های دیگر پایان می‌یابند و در این مرورگر وارد می‌مانید.',
  changeSuccess: 'رمز عبور تغییر کرد. نشست‌های دیگر پایان یافتند و نشست این مرورگر تازه شد.',
  changeIncorrect: 'رمز عبور فعلی درست نیست. دوباره وارد کنید.',
  changeSessionChanged:
    'نشست حساب تغییر کرده است. حساب را دوباره بررسی و اطلاعات را از نو وارد کنید.',
  changeUncertain:
    'نتیجهٔ تغییر رمز عبور تأیید نشد؛ ممکن است انجام شده باشد. حساب را دوباره بررسی کنید یا با رمز انتخابی وارد شوید. درخواست خودکار تکرار نمی‌شود.',
  changeLocalFailure:
    'رمز عبور در سرور تغییر کرد؛ دسترسی این مرورگر هنوز برقرار نیست. وضعیت خروج، اتصال و ذخیره‌سازی را بررسی کنید.',
  backAccount: 'بازگشت به حساب',
  resetTitle: 'انتخاب رمز عبور تازه',
  newPassword: 'رمز عبور تازه',
  confirmPassword: 'تکرار رمز عبور تازه',
  resetSubmit: 'ذخیرهٔ رمز عبور تازه',
  resetPending: 'در حال تغییر رمز عبور…',
  resetHelp:
    'رمز عبور تازه را وارد و تکرار کنید. پس از ذخیره، همهٔ نشست‌های این حساب پایان می‌یابند و باید دوباره وارد شوید.',
  resetSuccess:
    'رمز عبور تغییر کرد و همهٔ نشست‌های این حساب پایان یافتند. با رمز عبور تازه وارد شوید.',
  resetInvalid:
    'این پیوند معتبر نیست، منقضی شده، استفاده شده یا با پیوند تازه جایگزین شده است. ایمیل بازیابی تازه درخواست کنید.',
  resetWaiting:
    'پاسخ سرور هنوز نرسیده است؛ ممکن است رمز عبور تغییر کرده باشد. برای جلوگیری از تداخل نشست‌ها تا دریافت پاسخ صبر کنید؛ درخواست دوباره خودکار ارسال نمی‌شود.',
  resetUncertain:
    'نتیجهٔ تغییر رمز عبور تأیید نشد؛ ممکن است انجام شده باشد. می‌توانید با رمز عبور انتخابی وارد شوید، دوباره تلاش کنید یا ایمیل بازیابی تازه بخواهید.',
  resetUnavailable: 'بررسی پیوند ممکن نشد. اتصال را بررسی و دوباره تلاش کنید.',
  resetRetry: 'بررسی دوبارهٔ پیوند',
  resetReopen:
    'برای تغییر رمز عبور، پیوند ایمیل را دوباره باز کنید یا ایمیل بازیابی تازه درخواست کنید.',
  resetLocalFailure:
    'رمز عبور در سرور تغییر کرد. برنامه قفل است؛ ذخیره‌سازی مرورگر را بررسی کنید و برای ورود دوباره تلاش کنید.',
  resetCoordinationFailure:
    'هماهنگی یا ذخیره‌سازی مرورگر در دسترس نیست. تغییر رمز عبور ارسال نشد؛ دسترسی مرورگر را بررسی و دوباره تلاش کنید.',
  requestRecovery: 'درخواست بازیابی رمز عبور',
  recoveryTitle: 'بازیابی رمز عبور',
  recoveryConfirmationTitle: 'ایمیل بازیابی',
  recoveryReturnToSignin: 'بازگشت به ورود',
  editOrRetryRecovery: 'تغییر ایمیل یا درخواست دوباره',
  requestRecoveryEmail: 'درخواست ایمیل بازیابی',
  recoveryAccepted: authMessages.passwordRecoveryAccepted,
  recoveryFailed: 'درخواست انجام نشد. ایمیل شما حفظ شده است؛ دوباره تلاش کنید.',
  recoveryMailHelp:
    'ایمیل خود را وارد کنید. اگر حسابی واجد شرایط باشد، راهنمای بازیابی ارسال می‌شود. صندوق ورودی و پوشهٔ هرزنامه را بررسی کنید. فقط جدیدترین پیوند بازیابی تا ۳۰ دقیقه پس از صدور معتبر است؛ ایمیل قبلی ممکن است دیرتر برسد. درخواست یا باز کردن ایمیل، رمز عبور را تغییر نمی‌دهد.',
  accountAccessGuidance:
    'اگر حساب تأییدشده دارید، وارد شوید. برای تکمیل تأیید ایمیل می‌توانید پیوند تازه درخواست کنید. برای دریافت راهنمای بازیابی رمز عبور می‌توانید درخواست بدهید.',
  verificationAccepted:
    'اگر این نشانی واجد شرایط باشد، ایمیل تأیید ارسال می‌شود. صندوق ورودی و پوشهٔ هرزنامه را بررسی کنید. می‌توانید دوباره درخواست تأیید بدهید. اگر ایمیل شما تأیید شده است، وارد شوید.',
  accountTitle: 'حساب شما',
  accountVerified: 'ایمیل شما تأیید شده و حساب فعال است.',
  profileLocationTitle: 'محدودهٔ بازی',
  profileLocationSeparator: '، ',
  profileLocationEdit: 'ویرایش محدودهٔ بازی',
  profileLocationHelp: 'شهر و محله‌ای را انتخاب کنید که ترجیح می‌دهید آنجا بازی کنید.',
  profileLocationAttribution: '© مشارکت‌کنندگان OpenStreetMap',
  profileLocationCity: 'شهر',
  profileLocationNeighborhood: 'محله',
  profileLocationChooseCity: 'شهر را انتخاب کنید',
  profileLocationChooseNeighborhood: 'محله را انتخاب کنید',
  profileLocationNoCities: 'در حال حاضر شهری برای انتخاب موجود نیست.',
  profileLocationCityOnly: 'برای این شهر محله‌ای در دسترس نیست. محدوده در سطح شهر ذخیره می‌شود.',
  profileLocationLoading: 'در حال دریافت گزینه‌های محدودهٔ بازی…',
  profileLocationLoadFailed: 'دریافت گزینه‌های محدودهٔ بازی ممکن نشد.',
  profileLocationRetry: 'دریافت دوبارهٔ گزینه‌ها',
  profileLocationSave: 'ذخیرهٔ محدودهٔ بازی',
  profileLocationSaved: 'محدودهٔ بازی ذخیره شد.',
  profileLocationCityChanged: 'محلهٔ انتخاب‌شده با تغییر شهر پاک شد.',
  profileLocationClearNeighborhood: 'با ذخیرهٔ این تغییر، محلهٔ قبلی از محدودهٔ بازی حذف می‌شود.',
  profileLocationConfirmation: 'تأیید تغییر محدوده',
  profileLocationSavedCityOnly: 'محدوده در سطح شهر ذخیره شده است.',
  profileLocationBackToEdit: 'بازگشت به ویرایش',
  profileLocationConflict:
    'پروفایل تغییر کرده است. محدودهٔ ذخیره‌شده را بررسی کنید و دوباره ذخیره کنید.',
  profileLocationRejected: 'این محدوده اکنون قابل انتخاب نیست. گزینه‌ها را دوباره دریافت کنید.',
  profileLocationSaveFailed: 'ذخیرهٔ محدوده تأیید نشد. انتخاب‌های شما حفظ شده‌اند.',
  profileLocationCancel: 'انصراف از ویرایش محدوده',
  profileLocationRepairCity: 'شهر ذخیره‌شده دیگر قابل انتخاب نیست. یک شهر دیگر انتخاب کنید.',
  profileLocationRepairNeighborhood: 'محدودهٔ بازی کامل نیست. انتخاب محله را به‌روز کنید.',
  profileLocationCoverageUnknown: 'وضعیت محدودهٔ ذخیره‌شده فعلاً قابل بررسی نیست.',
  profilePlayingLevel: 'سطح بازی',
  profilePlayingLevelOptions: {
    beginner: 'مبتدی',
    intermediate: 'متوسط',
    advanced: 'پیشرفته',
  },
  profilePlayingLevelEdit: 'ویرایش سطح بازی',
  profilePlayingLevelChoose: 'یک گزینه را انتخاب کنید',
  profilePlayingLevelSave: 'ذخیرهٔ سطح بازی',
  profilePlayingLevelSaved: 'سطح بازی ذخیره شد.',
  profilePlayingLevelSavedValue: (level: string) => `سطح بازی ذخیره‌شده: ${level}`,
  profilePlayingLevelUnset: 'هنوز سطح بازی ذخیره نشده است.',
  profilePlayingLevelConflict:
    'پروفایل تغییر کرده است. سطح ذخیره‌شده را بررسی کنید و دوباره ذخیره کنید.',
  profilePlayingLevelSaveFailed: 'ذخیرهٔ سطح بازی تأیید نشد. انتخاب شما حفظ شده است.',
  profilePlayingGoals: 'هدف بازی',
  profilePlayingGoalsOptions: {
    friendly_practice: 'تمرین دوستانه',
    technique_practice: 'تمرین تکنیک',
    singles: 'بازی انفرادی',
    doubles: 'بازی دوبل',
  },
  profilePlayingGoalsEdit: 'ویرایش هدف بازی',
  profilePlayingGoalsSave: 'ذخیرهٔ هدف بازی',
  profilePlayingGoalsSaved: 'هدف بازی ذخیره شد.',
  profilePlayingGoalsUnset: 'هنوز انتخاب نشده',
  profilePlayingGoalsRequired: 'حداقل یک هدف بازی انتخاب کنید.',
  profilePlayingGoalsConflict: 'پروفایل تغییر کرده است. هدف‌های ذخیره‌شده را بررسی کنید.',
  profilePlayingGoalsSaveDraft: 'ذخیرهٔ انتخاب‌های جدید',
  profilePlayingGoalsUseSaved: 'استفاده از هدف‌های ذخیره‌شده',
  profilePlayingGoalsUnconfirmed: 'ذخیرهٔ هدف بازی تأیید نشد. انتخاب شما حفظ شده است.',
  profileWeeklyAvailability: 'زمان‌های آزاد هفتگی',
  profileWeeklyAvailabilityContext: 'هر روز، به وقت تهران',
  profileWeeklyAvailabilityOptions: {
    morning: { label: 'صبح', hours: '۰۷:۰۰–۱۲:۰۰' },
    afternoon: { label: 'بعدازظهر', hours: '۱۲:۰۰–۱۷:۰۰' },
    evening: { label: 'عصر', hours: '۱۷:۰۰–۲۲:۰۰' },
  },
  profileWeeklyAvailabilityEdit: 'ویرایش زمان‌های آزاد هفتگی',
  profileWeeklyAvailabilitySave: 'ذخیرهٔ زمان‌های آزاد هفتگی',
  profileWeeklyAvailabilitySaved: 'زمان‌های آزاد هفتگی ذخیره شد.',
  profileWeeklyAvailabilityUnset: 'هنوز انتخاب نشده',
  profileWeeklyAvailabilityRequired: 'حداقل یک بازهٔ زمانی انتخاب کنید.',
  profileWeeklyAvailabilityConflict: 'پروفایل تغییر کرده است. زمان‌های ذخیره‌شده را بررسی کنید.',
  profileWeeklyAvailabilitySaveDraft: 'ذخیرهٔ زمان‌های جدید',
  profileWeeklyAvailabilityUseSaved: 'استفاده از زمان‌های ذخیره‌شده',
  profileWeeklyAvailabilityUnconfirmed: 'ذخیرهٔ زمان‌های آزاد تأیید نشد. انتخاب شما حفظ شده است.',
  profilePhotoTitle: 'عکس پروفایل',
  profilePhotoChoose: 'انتخاب عکس',
  profilePhotoCamera: 'گرفتن عکس',
  profilePhotoOpenCamera: 'باز کردن دوربین',
  profilePhotoCloseCamera: 'بستن دوربین',
  profilePhotoCameraPreview: 'پیش‌نمایش دوربین',
  profilePhotoOpeningCamera: 'در حال باز کردن دوربین…',
  profilePhotoCameraUnavailable:
    'دوربین در دسترس نیست یا اجازهٔ استفاده از آن داده نشد. می‌توانید فایلی انتخاب کنید.',
  profilePhotoNameFirst: 'ابتدا نام نمایشی خود را ذخیره کنید.',
  profilePhotoHelp: 'JPEG، PNG یا WebP ثابت، تا ۴ مگابایت.',
  profilePhotoAvatar: 'عکس ذخیره‌شدهٔ پروفایل',
  profilePhotoAvatarPreview: 'پیش‌نمایش نمایه',
  profilePhotoDiscoveryPreview: 'پیش‌نمایش کارت کشف',
  profilePhotoHorizontal: 'موقعیت افقی',
  profilePhotoVertical: 'موقعیت عمودی',
  profilePhotoSave: 'ذخیرهٔ عکس',
  profilePhotoSaving: 'در حال ذخیرهٔ تغییر…',
  profilePhotoSaved: 'عکس پروفایل ذخیره شد.',
  profilePhotoRemove: 'حذف عکس',
  profilePhotoConfirmRemove: 'تأیید حذف عکس',
  profilePhotoRemoveWarning: 'عکس فعلی حذف می‌شود. بعداً می‌توانید عکس دیگری اضافه کنید.',
  profilePhotoRemoved: 'عکس پروفایل حذف شد.',
  profilePhotoSuperseded: 'این تغییر ثبت شد و اکنون عکس پروفایل دوباره تغییر کرده است.',
  profilePhotoConflict:
    'پروفایل تغییر کرده است. وضعیت فعلی را بررسی کنید و در صورت تمایل تغییر را دوباره تأیید کنید.',
  profilePhotoConfirmSave: 'تأیید دوبارهٔ ذخیرهٔ عکس',
  profilePhotoUnconfirmed: 'ذخیرهٔ تغییر تأیید نشد. دوباره تلاش کنید.',
  profilePhotoLoadFailed: 'عکس پروفایل دریافت نشد.',
  profilePhotoLoading: 'در حال دریافت عکس پروفایل…',
  profilePhotoRetry: 'دریافت دوبارهٔ عکس',
  profilePhotoErrors: {
    'too-large': 'حجم تصویر نباید بیشتر از ۴ مگابایت باشد.',
    'too-small': 'تصویر باید برای برش عمودی دست‌کم ۲۴۰ در ۳۲۰ پیکسل جا داشته باشد.',
    dimensions: 'تصویر نباید از ۳۲ مگاپیکسل یا ۸۱۹۲ پیکسل در هر ضلع بیشتر باشد.',
    'invalid-image': 'این فایل تصویر معتبر نیست.',
    'unsupported-format': 'یک تصویر ثابت JPEG، PNG یا WebP انتخاب کنید.',
    'invalid-request': 'ذخیرهٔ عکس انجام نشد. دوباره تلاش کنید.',
    forbidden: 'اجازهٔ تغییر عکس پروفایل وجود ندارد.',
    unavailable: 'ذخیرهٔ تغییر تأیید نشد. دوباره تلاش کنید.',
    'session-changed': 'نشست حساب تغییر کرده است.',
  },
  playerIdentity: 'هویت بازیکن',
  profileAvatarPlaceholder: 'نمایهٔ پیش‌فرض',
  displayName: 'نام نمایشی',
  displayNameRequirements: profileMessages.displayNameRequirements,
  profileLoading: 'در حال دریافت نام نمایشی…',
  profileLoadFailed: 'نام نمایشی دریافت نشد.',
  profileRetryLoad: 'دریافت دوبارهٔ نام',
  profileSaving: 'در حال ذخیرهٔ نام…',
  profileSave: 'ذخیرهٔ نام',
  profileSaved: 'نام نمایشی ذخیره شد.',
  profileConflict:
    'پروفایل از زمان شروع ویرایش تغییر کرده است. نام واردشده را ذخیره کنید یا نام ذخیره‌شده را به کار ببرید.',
  profileSavedName: 'نام ذخیره‌شده:',
  profileNoName: 'هنوز نامی ذخیره نشده است.',
  profileSaveDraft: 'ذخیرهٔ نام واردشده',
  profileUseSaved: 'استفاده از نام ذخیره‌شده',
  profileSaveRejected: 'نام نمایشی ذخیره نشد. نام واردشده حفظ شده است.',
  profileSaveUnconfirmed: 'ذخیره شدن نام تأیید نشد. نام واردشده حفظ شده است.',
  accountFeaturesUnavailable: 'تکمیل پروفایل و کشف بازیکن هنوز در دسترس نیستند.',
  accountLoading: 'در حال بررسی حساب…',
  sessionRequired: 'برای دسترسی به حساب، وارد شوید.',
  sessionExpired: 'نشست شما معتبر نیست یا پایان یافته است. برای ادامه دوباره وارد شوید.',
  sessionRecovery:
    'برای بازگشت به حساب، دوباره وارد شوید. پس از ورود، وضعیت حساب فعلی بررسی می‌شود.',
  sessionUnavailable: 'دسترسی به حساب فعلاً ممکن نیست. اتصال را بررسی و دوباره تلاش کنید.',
  refreshAccount: 'بررسی دوبارهٔ حساب',
  continueCurrentAccount: 'ادامه با حساب فعلی',
  currentAccountGuidance:
    'پیوند تأیید، حساب واردشده را تغییر نمی‌دهد. برای ادامه، حساب فعلی دوباره بررسی می‌شود.',
  signupTitle: 'حساب خودت را بساز',
  signupReturningMember: 'حساب داری؟ وارد شو',
  email: 'ایمیل',
  password: 'رمز عبور',
  hidePassword: 'پنهان کردن رمز عبور',
  showPassword: 'نمایش رمز عبور',
  sending: 'در حال ارسال…',
  signup: 'ساخت حساب',
  checkEmail: 'ایمیل خود را بررسی کنید',
  signupConfirmationTitle: 'تأیید ایمیل',
  signupConfirmationAccepted: 'اگر این نشانی واجد شرایط باشد، ایمیل تأیید ارسال می‌شود.',
  signupConfirmationNext: 'پیوند تأیید را باز کنید و پس از تأیید وارد شوید.',
  verificationResendAccepted: 'اگر این نشانی واجد شرایط باشد، ایمیل تأیید دوباره ارسال می‌شود.',
  emailPrefix: 'ایمیل:',
  resendVerification: 'درخواست دوبارهٔ ایمیل تأیید',
  requestVerification: 'درخواست ایمیل تأیید',
  verificationMailHelp:
    'صندوق ورودی و پوشهٔ هرزنامه را بررسی کنید. فقط جدیدترین پیوند تأیید معتبر است؛ ایمیل قدیمی ممکن است دیرتر برسد.',
  retryCountdown: (seconds: number) =>
    `امکان درخواست دوباره تا ${seconds.toLocaleString('fa-IR')} ثانیهٔ دیگر.`,
  welcomeTitle: 'هم‌بازی بعدی‌ات را پیدا کن.',
  welcomeTagline: 'نزدیک تو، هم‌سطح تو، در زمان مناسب.',
  requestFailed: 'درخواست انجام نشد. دوباره تلاش کنید.',
  connectionFailed: 'ارتباط برقرار نشد. دوباره تلاش کنید.',
  requestFreshEmail: 'درخواست ایمیل تازه',
  description: 'هم‌بازی تنیس خودت را پیدا کن.',
  authBack: 'بازگشت',
  signinTitle: 'خوش برگشتی',
  signinHelp: 'برای ادامه وارد حساب تندر شو.',
  signinRecovery: 'رمز عبور را فراموش کرده‌ام',
  backToSignup: 'بازگشت به ساخت حساب',
  verificationReady: 'برای تأیید نشانی ایمیل، ادامه را بزنید.',
  verificationPending: 'در حال بررسی پیوند تأیید…',
  verificationSuccess: 'ایمیل تأیید شد. می‌توانید وارد حساب خود شوید.',
  verificationInvalid:
    'این پیوند معتبر نیست، منقضی شده، استفاده شده یا با پیوند تازه جایگزین شده است. می‌توانید ایمیل تازه درخواست کنید. اگر ایمیل شما قبلاً تأیید شده است، نیاز به تأیید دوباره نیست. می‌توانید وارد حساب خود شوید.',
  verificationUnavailable:
    'ارتباط برقرار نشد. تأیید ایمیل انجام‌شده فرض نمی‌شود؛ دوباره تلاش کنید.',
  verifyEmail: 'تأیید ایمیل',
  checking: 'در حال بررسی…',
  retryVerification: 'تلاش دوباره برای تأیید',
  confirmVerification: 'ادامه و تأیید ایمیل',
  backHome: 'بازگشت به صفحهٔ آغاز',
} as const;

export function formatProfilePlayingGoals(goals: readonly PlayingGoal[] = []) {
  const labels = playingGoalIds
    .filter((goal) => goals.includes(goal))
    .map((goal) => messages.profilePlayingGoalsOptions[goal]);
  return labels.length ? labels.join('، ') : messages.profilePlayingGoalsUnset;
}

export function formatAvailabilityWindow(window: AvailabilityWindow) {
  const { label, hours } = messages.profileWeeklyAvailabilityOptions[window];
  return `${label} \u2066${hours}\u2069`;
}

export function formatWeeklyAvailability(windows: readonly AvailabilityWindow[] = []) {
  const labels = availabilityWindowIds
    .filter((window) => windows.includes(window))
    .map(formatAvailabilityWindow);
  return labels.length ? labels.join('، ') : messages.profileWeeklyAvailabilityUnset;
}
