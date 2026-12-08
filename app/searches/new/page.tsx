import { SearchWizard } from '@/components/local/search-wizard';
import { redirect } from 'next/navigation';
import { getServerUser } from '@/lib/local/server-session';

export default async function NewSearchPage() {
  const user=await getServerUser();
  if(!user)redirect('/auth?next=%2Fsearches%2Fnew');
  return <SearchWizard />;
}
