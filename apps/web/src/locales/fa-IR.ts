import { authMessages } from '@tender/contracts';

// Persian product copy. Keep user-facing text out of templates and application logic.
export const messages = {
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
  requestRecovery: 'درخواست بازیابی رمز عبور',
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
  signupTagline: 'هم‌بازی بعدی‌ات را پیدا کن. هم‌سطح تو، نزدیک تو.',
  email: 'ایمیل',
  password: 'رمز عبور',
  hidePassword: 'پنهان کردن رمز عبور',
  showPassword: 'نمایش رمز عبور',
  sending: 'در حال ارسال…',
  signup: 'ساخت حساب',
  checkEmail: 'ایمیل خود را بررسی کنید',
  emailPrefix: 'ایمیل:',
  resendVerification: 'درخواست دوبارهٔ ایمیل تأیید',
  editEmail: 'اصلاح نشانی ایمیل',
  requestVerification: 'درخواست ایمیل تأیید',
  verificationMailHelp:
    'صندوق ورودی و پوشهٔ هرزنامه را بررسی کنید. فقط جدیدترین پیوند تأیید معتبر است؛ ایمیل قدیمی ممکن است دیرتر برسد.',
  retryCountdown: (seconds: number) =>
    `امکان درخواست دوباره تا ${seconds.toLocaleString('fa-IR')} ثانیهٔ دیگر.`,
  welcomeTitle: 'هم‌بازی بعدی‌ات را پیدا کن.',
  welcomeTagline: 'هم‌سطح تو، نزدیک تو.',
  requestFailed: 'درخواست انجام نشد. دوباره تلاش کنید.',
  connectionFailed: 'ارتباط برقرار نشد. دوباره تلاش کنید.',
  requestFreshEmail: 'درخواست ایمیل تازه',
  description: 'هم‌بازی تنیس خودت را پیدا کن.',
  signinTitle: 'ورود به تندر',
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
