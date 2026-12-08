'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Brand } from '@/components/brand';
import { CityAnalytics } from '@/components/city/city-analytics';
import { LanguageSwitcher } from '@/components/language-switcher';
import { useI18n } from '@/lib/i18n';

export default function CityPage() {
  const {t}=useI18n();
  return <main className="city-page"><header className="workspace-header"><Brand/><div className="lost-header-actions"><LanguageSwitcher/><Link href="/" className="back-link"><ArrowLeft size={15}/> {t('city.nav')}</Link></div></header><section className="city-heading"><div className="section-kicker">{t('city.kicker')}</div><h1>{t('city.title')}</h1><p>{t('city.intro')}</p></section><CityAnalytics/><footer className="city-foot">{t('city.privacy')}</footer></main>;
}
