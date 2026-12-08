export function TrackWordmark({ dark = false }: { dark?: boolean }) {
  return <span className={`track-wordmark${dark ? ' track-wordmark-dark' : ''}`}>
    <span className="track-wordmark-text" data-text="TRACK EASILY">TRACK EASILY</span>
  </span>;
}
