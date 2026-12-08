import { SearchReplay } from '@/components/searches/search-replay';

export default async function SearchReplayPage({params}:{params:Promise<{id:string}>}) {
  const {id}=await params;
  return <SearchReplay searchId={id}/>;
}
