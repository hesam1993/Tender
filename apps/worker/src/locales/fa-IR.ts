// Persian product copy. Keep user-facing text out of templates and application logic.
export const messages = {
  verificationSubject: 'تأیید ایمیل تندر',
  verificationBody: (url: string) =>
    `برای تأیید ایمیل خود در تندر، این پیوند را باز کنید:\n${url}\nاین پیوند تا ۲۴ ساعت پس از صدور معتبر است. فقط جدیدترین پیوند معتبر است؛ ایمیل قبلی ممکن است دیرتر برسد. اگر درخواست نداده‌اید، این پیام را نادیده بگیرید.`,
} as const;
