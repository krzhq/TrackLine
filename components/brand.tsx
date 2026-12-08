'use client';

import Image from 'next/image';
import Link from 'next/link';
import avatar from '@/avatar.png';

export function Brand({ light = false }: { light?: boolean }) {
  return <Link href="/" className={`brand track-brand ${light ? 'brand-light' : ''}`} aria-label="Trackline — Track">
    <Image src={avatar} alt="Trackline" priority sizes="140px" />
  </Link>;
}
