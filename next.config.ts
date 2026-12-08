import type { NextConfig } from 'next';

const config: NextConfig = {
  distDir: process.env.TRACKLINE_BUILD_DIR || '.next',
  devIndicators: false,
  async rewrites(){
    const backend=process.env.BACKEND_URL;
    if(!backend)return [];
    const url=new URL(backend);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('BACKEND_URL must be an HTTP(S) backend origin.');
    return {beforeFiles:[{source:'/api/:path*',destination:`${url.origin}/api/:path*`}],afterFiles:[],fallback:[]};
  },
};

export default config;
