import { fundChangeStory, storyDate, type StoryItem } from '@fwos/core';
import { whenText } from '@/lib/ai-key-view';
import { StoryList } from './FundMailCard';

/** The change list kept with each imported statement (cas_imports.changes). */
export interface StoredChanges {
  summary?: string;
  items?: (StoryItem & { applied?: boolean })[];
}

/**
 * The statements applied lately (by the automatic check, by Apply or by an upload) and what each changed, in the same plain words as
 * the preview: so a statement applied while you were away is never a silent change.
 */
export function RecentStatements({
  rows,
  names,
}: {
  rows: {
    id: string;
    owner: string;
    receivedOn: string;
    appliedAt: string;
    changes: StoredChanges | null;
  }[];
  names: Map<string, string>;
}) {
  return (
    <section className="card wide" aria-labelledby="fm-recent">
      <div className="cardhead">
        <h2 id="fm-recent">Statements applied lately</h2>
        <span className="small muted">What each one changed</span>
      </div>
      {rows.length === 0 ? (
        <p className="empty">No fund statement has been applied yet.</p>
      ) : (
        <ul className="fm-statements">
          {rows.map((r) => {
            const story = fundChangeStory(
              (r.changes?.items ?? []).filter((i) => i.applied !== false),
              (id) => names.get(id) ?? 'someone',
            );
            return (
              <li key={r.id} className="fm-statement" data-testid="fm-recent">
                <details>
                  <summary>
                    <strong>{r.owner}</strong>: statement of {storyDate(r.receivedOn)}, applied{' '}
                    {whenText(r.appliedAt)}. {story.headline}.
                  </summary>
                  <StoryList story={story} />
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
