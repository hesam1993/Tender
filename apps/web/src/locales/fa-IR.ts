import { authMessages } from '@tender/contracts';

// Persian product copy. Keep user-facing text out of templates and application logic.
export const messages = {
  invalidEmail: authMessages.invalidEmail,
  requestLimited: 'درخواست موقتاً محدود شده است.',
  signupFailed: 'درخواست انجام نشد. ایمیل شما حفظ شده است؛ دوباره تلاش کنید.',
  networkFailed: 'ارتباط برقرار نشد. اتصال اینترنت را بررسی و دوباره تلاش کنید.',
  brand: 'تندر',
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
  signinUnavailable:
    'ورود و بازیابی رمز عبور هنوز در این نسخه آماده نیست. پس از تأیید ایمیل، با آماده شدن بخش ورود می‌توانید ادامه دهید.',
  backToSignup: 'بازگشت به ساخت حساب',
  verificationReady: 'برای تأیید نشانی ایمیل، ادامه را بزنید.',
  verificationPending: 'در حال بررسی پیوند تأیید…',
  verificationSuccess: 'ایمیل تأیید شد. ورود به حساب هنوز در دسترس نیست.',
  verificationInvalid:
    'این پیوند معتبر نیست، منقضی شده، استفاده شده یا با پیوند تازه جایگزین شده است. می‌توانید ایمیل تازه درخواست کنید. اگر ایمیل شما قبلاً تأیید شده است، نیاز به تأیید دوباره نیست. ورود به حساب هنوز در دسترس نیست.',
  verificationUnavailable:
    'ارتباط برقرار نشد. تأیید ایمیل انجام‌شده فرض نمی‌شود؛ دوباره تلاش کنید.',
  verifyEmail: 'تأیید ایمیل',
  checking: 'در حال بررسی…',
  retryVerification: 'تلاش دوباره برای تأیید',
  confirmVerification: 'ادامه و تأیید ایمیل',
  backHome: 'بازگشت به صفحهٔ آغاز',
} as const;
