import { QrParkPage } from '@/components/city/qr-park-page';

export default async function PublicParkPage({params}:{params:Promise<{code:string}>}){
  const {code}=await params;
  return <QrParkPage code={code}/>;
}
