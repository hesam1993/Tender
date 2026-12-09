// Persian product copy. Keep user-facing text out of templates and application logic.
export const messages = {
  catalogCityNotFound: 'این شهر در فهرست یافت نشد.',
  catalogNeighborhoodNotFound: 'این محله در فهرست این شهر یافت نشد.',
  catalogVenueNotFound: 'این مجموعهٔ تنیس در فهرست یافت نشد.',
  catalogNeighborhoodPending: 'فهرست محله‌های این شهر هنوز بررسی نشده است.',
  catalogLocationInvalid: 'محله‌ای معتبر برای این شهر انتخاب کنید.',
  profileVenueRemovalConfirmation:
    'صفحهٔ حساب را تازه کنید یا دوباره باز کنید و حذف زمین‌ها را بررسی کنید.',
  forbidden: 'درخواست مجاز نیست.',
  invalidInput: 'اطلاعات را بررسی کنید.',
  retryLater: 'لطفاً کمی بعد دوباره تلاش کنید.',
  connectionFailed: 'ارتباط برقرار نشد. دوباره تلاش کنید.',
  invalidCredentials: 'ایمیل یا رمز عبور درست نیست یا ورود به این حساب مجاز نیست.',
  sessionRequired: 'برای دسترسی به حساب، وارد شوید.',
} as const;
