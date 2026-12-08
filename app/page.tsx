'use client';

import Link from 'next/link';
import { TrackWordmark } from '@/components/track-wordmark';
import { useAccount } from '@/lib/local/client';
import { useI18n } from '@/lib/i18n';

export default function HomePage() {
  const { locale } = useI18n();
  const { user } = useAccount();
  const label = locale === 'en' ? 'Start a search' : locale === 'kk' ? 'Іздеуді бастау' : 'Начать поиск';
  const copy = locale === 'en' ? ['Trackline brings your search team together on one map.', 'Create a search', 'Mark an area and divide it into sectors.', 'Join the team', 'See participants and routes on the map.', 'Keep track', 'Follow the progress of your search.', 'Registration'] : locale === 'kk' ? ['Trackline іздеу тобын бір картада біріктіреді.', 'Іздеу жасаңыз', 'Аймақты белгілеп, секторларға бөліңіз.', 'Топқа қосылыңыз', 'Қатысушылар мен бағыттарды картадан көріңіз.', 'Нәтижені бақылаңыз', 'Іздеу барысын қадағалаңыз.', 'Тіркелу'] : ['Обьединяем поисковую команду на одной карте', 'Создайте поиск', 'Отметьте территорию и разделите её на секторы.', 'Соберите команду', 'Участники и их маршруты — на общей карте.', 'Следите за поиском', 'Смотрите, какие участки уже обследованы.', 'Регистрация'];
  return <main className="track-home">
    <section className="track-hero" aria-label="Track">
      <h1 className="track-hero-heading"><TrackWordmark /></h1>
      <p className="track-hero-description">{copy[0]}</p>
      <div className="track-hero-actions"><Link className="track-primary" href={user?'/searches/new':'/auth?next=%2Fsearches%2Fnew'}>{label}</Link>{!user&&<Link className="track-secondary" href="/auth">{copy[7]}</Link>}</div>
    </section>
    <section className="track-features" aria-label="Trackline">{[0,1,2].map((index)=><article key={index}><h2>{copy[index*2+1]}</h2><p>{copy[index*2+2]}</p></article>)}</section>
  </main>;
}
