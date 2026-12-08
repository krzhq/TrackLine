import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Trackline — координация поисков',
    short_name: 'Trackline',
    description: 'Координация добровольческих поисков в городе и лесопарках',
    start_url: '/',
    display: 'standalone',
    background_color: '#f6f5ef',
    theme_color: '#1b211c',
    lang: 'ru',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' }],
  };
}
