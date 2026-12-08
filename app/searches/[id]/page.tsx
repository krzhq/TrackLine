import { SearchWorkspace } from '@/components/local/search-workspace';

export default async function VolunteerSearchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SearchWorkspace key={id} searchId={id} />;
}
