export type LocalUser = { id: string; email: string; name: string; role: 'user' | 'coordinator' };
export type Coordinates = [number, number];
export type SearchStatus = 'pending' | 'active' | 'rejected' | 'closed';
export type SearchDraft = {
  name: string; age: number | null; lastSeen: string; clothing: string; description: string;
  features: string[]; area: string; point: Coordinates | null;
};
export type SearchSummary = SearchDraft & {
  id: string; creatorId: string; creatorName: string; status: SearchStatus; createdAt: string;
  decisionNote: string; memberCount: number; isMember: boolean;
};
export type SearchMessage = {
  id: string; authorId: string; authorName: string; body: string; createdAt: string;
  channel: 'group' | 'private'; kind: 'message' | 'log'; mediaId: string | null; annotationId: string | null;
};
export type Annotation = {
  id: string; authorId: string; authorName: string; createdAt: string;
  geometry: { type: 'Point'; coordinates: Coordinates } | { type: 'Polygon'; coordinates: Coordinates[][] };
  kind: 'point' | 'covered' | 'area'; note: string; mediaId: string | null;
};
export type SearchDetail = {
  search: SearchSummary; messages: SearchMessage[]; annotations: Annotation[];
  members: Array<{ id: string; name: string; role: LocalUser['role'] }>;
  canAccess: boolean; canReview: boolean; canPrivate: boolean;
};
export type Notification = { id: string; searchId: string; body: string; createdAt: string; read: boolean };
