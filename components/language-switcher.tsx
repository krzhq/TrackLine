'use client';

import { useI18n, type Locale } from '@/lib/i18n';

export function LanguageSwitcher(){
  const {locale,setLocale,t}=useI18n();
  return <label className="language-switcher"><span className="sr-only">{t('language.name')}</span><select aria-label={t('language.name')} value={locale} onChange={event=>setLocale(event.target.value as Locale)}><option value="ru">{t('language.ru')}</option><option value="kk">{t('language.kk')}</option><option value="en">{t('language.en')}</option></select></label>;
}
