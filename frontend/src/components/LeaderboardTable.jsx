import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { EmptyState, StatusBadge } from './ui';
import { filterAndSortStandings } from '../utils/uiHelpers';

export { filterAndSortStandings };

export default function LeaderboardTable({
  tournamentName,
  standings = [],
  totalRounds = 0,
  statusMode = 'LIVE',
  version = null,
  publishedAt = null,
  ageCategories = [],
  selectedAgeCategory = '',
  onAgeCategoryChange = null
}) {
  const [query, setQuery] = useState('');
  const [localCategory, setLocalCategory] = useState('');

  const activeCategory = onAgeCategoryChange ? selectedAgeCategory : localCategory;
  const setCategory = onAgeCategoryChange || setLocalCategory;

  const roundNumbers = useMemo(() => {
    const maxFromData = standings.reduce(
      (max, row) => Math.max(max, (row.roundScores || []).length),
      0
    );
    const count = Math.max(Number(totalRounds || 0), maxFromData);
    return Array.from({ length: count }, (_, idx) => idx + 1);
  }, [standings, totalRounds]);

  const visible = useMemo(
    () => filterAndSortStandings(standings, { query, ageCategory: activeCategory }),
    [standings, query, activeCategory]
  );

  const badge =
    statusMode === 'PUBLISHED'
      ? { tone: 'success', label: `Official Final Standings${version ? ` · v${version}` : ''}` }
      : statusMode === 'PENDING_FINAL_REVIEW'
        ? { tone: 'warning', label: 'Pending Final Review (Unofficial)' }
        : { tone: 'info', label: 'Live Standings (Provisional)' };

  return (
    <section className="panel" aria-label={statusMode === 'PUBLISHED' ? 'Published final standings' : 'Live standings'}>
      <div className="panel-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
            <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
            <span className="eyebrow tabular">{standings.length} participants</span>
          </div>
          <h2>{tournamentName || 'Tournament Standings'}</h2>
          <p>
            {statusMode === 'PUBLISHED'
              ? `Immutable official result${publishedAt ? ` published ${new Date(publishedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}.`
              : 'Calculated from individual round scores. Live totals are provisional until final publication.'}
          </p>
        </div>
      </div>

      <div className="toolbar">
        <label className="search-box">
          <Search size={15} aria-hidden="true" />
          <span className="sr-only">Search participant</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search player by name"
          />
        </label>
        {ageCategories.length > 0 && (
          <select
            className="select-input"
            aria-label="Filter standings by age category"
            value={activeCategory}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All age categories</option>
            {ageCategories.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
          </select>
        )}
      </div>

      {!visible.length ? (
        <EmptyState
          title="No standings to display"
          description={standings.length ? 'No players match the current search or category filter.' : 'Verified participants and recorded round scores will appear here.'}
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Player</th>
                <th>Category</th>
                {roundNumbers.map((r) => (
                  <th key={r} className="center">R{r}</th>
                ))}
                <th className="num">Total</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const rank = row.finalRank ?? row.rank;
                const rowClass = rank === 1 ? 'leaderboard-top1' : rank === 2 ? 'leaderboard-top2' : rank === 3 ? 'leaderboard-top3' : '';
                const scoreMap = new Map((row.roundScores || []).map((s) => [s.roundNumber, s.score]));
                return (
                  <tr key={row.participantId} className={rowClass}>
                    <td className="rank-cell">
                      #{rank}
                      {row.manualFinalRank && row.manualFinalRank !== row.rank ? ` (TB #${row.manualFinalRank})` : ''}
                    </td>
                    <td>
                      <strong>{row.fullName}</strong>
                      {row.section && <div className="muted">{row.section}</div>}
                    </td>
                    <td>{row.ageCategory || 'Open'}</td>
                    {roundNumbers.map((r) => {
                      const val = scoreMap.get(r);
                      return (
                        <td key={r} className="center">
                          <span className={`score-pill ${val === null || val === undefined ? 'score-pill-empty' : ''}`}>
                            {val === null || val === undefined ? '—' : val}
                          </span>
                        </td>
                      );
                    })}
                    <td className="num total-points">{row.totalPoints}</td>
                    <td>
                      {row.isTied ? (
                        <StatusBadge tone="warning">Tied (G{row.tieGroup})</StatusBadge>
                      ) : row.status && row.status !== 'VERIFIED' ? (
                        <StatusBadge tone="neutral">{row.status}</StatusBadge>
                      ) : (
                        <StatusBadge tone="success">Active</StatusBadge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
