import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  fetchMemberRevisions,
  fetchPublishFeed,
  memberRevisionsQueryKey,
  PENDING_VERIFICATIONS_QUERY_KEY,
  PUBLISH_FEED_QUERY_KEY,
  type PublishFeedEntry,
  releaseMemberSlug,
  rollbackMemberSite,
  unpublishMemberSite,
} from './lib/api';
import { personalSiteHost } from './lib/personal-site';

/**
 * The Organiser's post-verification controls on the Organiser page — the
 * safety net once instant publishing exists (imported by OrganiserPage; kept
 * out of pages.tsx like my-site.tsx is).
 *
 * The PUBLISH FEED gives visibility: recent Publishes newest first, each with
 * a live link and the "+N images" flag when a Revision added images over the
 * member's previous one — images arrive by upload, the riskiest class of
 * change, so those entries earn the Organiser's eye first. "Manage" opens a
 * member's Revision history with the surgical responses: ROLLBACK re-points
 * live at an earlier Revision (the member's Draft is untouched; no-cache
 * serving makes it immediate), UNPUBLISH is the trust reset (off the air AND
 * the verified stamp cleared, so the next Publish re-enters Verification),
 * and RELEASE NAME — rare, behind a confirm — frees a rude or squatted name
 * while keeping the member's Draft.
 */

/** The member a "Manage" click selected out of the feed. */
interface ManagedMember {
  userId: string;
  memberLabel: string;
  slug: string | null;
}

function publishedAtLabel(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function PublishFeedSection() {
  const feedQuery = useQuery({
    queryKey: PUBLISH_FEED_QUERY_KEY,
    queryFn: fetchPublishFeed,
    retry: false,
  });
  const [managed, setManaged] = useState<ManagedMember | null>(null);

  if (feedQuery.isPending) {
    return (
      <>
        <h2>Publish feed</h2>
        <p>Loading recent Publishes…</p>
      </>
    );
  }
  if (feedQuery.error) {
    return (
      <>
        <h2>Publish feed</h2>
        <p>Could not load the publish feed. Please try again.</p>
      </>
    );
  }

  const feed = feedQuery.data;

  return (
    <>
      <h2>Publish feed</h2>
      <p>
        Every Publish, newest first — your visibility after Verification. Entries that added images
        are flagged. Manage a member to roll back, unpublish, or release their name.
      </p>
      {feed.length === 0 ? (
        <p>No Publishes yet.</p>
      ) : (
        <ul className="member-list">
          {feed.map((entry) => (
            <FeedRow
              key={entry.revisionId}
              entry={entry}
              onManage={() =>
                setManaged({
                  userId: entry.userId,
                  memberLabel: entry.memberLabel,
                  slug: entry.slug,
                })
              }
            />
          ))}
        </ul>
      )}
      {managed && (
        <MemberSiteControls
          key={managed.userId}
          member={managed}
          onClose={() => setManaged(null)}
        />
      )}
    </>
  );
}

function FeedRow({ entry, onManage }: { entry: PublishFeedEntry; onManage: () => void }) {
  const host = entry.slug ? personalSiteHost(entry.slug) : null;
  return (
    <li className="member-row">
      <span className="member-name">
        <strong>{entry.memberLabel}</strong>
        {host ? (
          <a className="muted" href={`https://${host}`} target="_blank" rel="noreferrer">
            {host}
          </a>
        ) : (
          <span className="muted">name released</span>
        )}
        <span className="muted">{publishedAtLabel(entry.publishedAt)}</span>
        {entry.imagesAdded > 0 && <span className="badge">+{entry.imagesAdded} images</span>}
        {entry.isLive && <span className="badge">Live</span>}
        {entry.isPending && <span className="badge">Awaiting Verification</span>}
      </span>
      <div className="member-actions">
        <button type="button" onClick={onManage}>
          Manage
        </button>
      </div>
    </li>
  );
}

/**
 * One member's Revision history + the three lifecycle controls. Every action
 * refresh includes the feed, the member's Revisions, and the Verification
 * queue — an unpublish or release changes all three views at once.
 */
function MemberSiteControls({ member, onClose }: { member: ManagedMember; onClose: () => void }) {
  const queryClient = useQueryClient();
  const revisionsQuery = useQuery({
    queryKey: memberRevisionsQueryKey(member.userId),
    queryFn: () => fetchMemberRevisions(member.userId),
    retry: false,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: PUBLISH_FEED_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: memberRevisionsQueryKey(member.userId) });
    void queryClient.invalidateQueries({ queryKey: PENDING_VERIFICATIONS_QUERY_KEY });
  };
  const rollback = useMutation({ mutationFn: rollbackMemberSite, onSuccess: refresh });
  const unpublish = useMutation({ mutationFn: unpublishMemberSite, onSuccess: refresh });
  const release = useMutation({ mutationFn: releaseMemberSlug, onSuccess: refresh });
  const busy = rollback.isPending || unpublish.isPending || release.isPending;
  const actionError = rollback.error ?? unpublish.error ?? release.error;

  function onRelease() {
    const name = member.slug ? personalSiteHost(member.slug) : 'this name';
    // Rare and deliberate: freeing a name lets ANYONE claim it afterwards.
    if (
      window.confirm(
        `Release ${name}? The member keeps their Draft, but anyone can claim the name afterwards.`,
      )
    ) {
      release.mutate(member.userId);
    }
  }

  return (
    <div className="site-controls">
      <div className="site-controls-head">
        <span className="member-name">
          <strong>{member.memberLabel}</strong>
          {member.slug && <span className="muted">{personalSiteHost(member.slug)}</span>}
        </span>
        <div className="member-actions">
          <button type="button" disabled={busy} onClick={() => unpublish.mutate(member.userId)}>
            Unpublish
          </button>
          <button type="button" className="danger" disabled={busy} onClick={onRelease}>
            Release name
          </button>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <p className="muted">
        Unpublish takes the site off the air and clears the verified stamp — the next Publish is
        verified again. Release name frees the name itself; the Draft is kept either way.
      </p>

      {actionError && (
        <div className="form-error" role="alert">
          <p>{actionError.message}</p>
        </div>
      )}

      {revisionsQuery.isPending && <p>Loading Revisions…</p>}
      {revisionsQuery.error && <p>Could not load this member's Revisions. Please try again.</p>}
      {revisionsQuery.data && (
        <ul className="member-list">
          {revisionsQuery.data.map((revision) => (
            <li key={revision.revisionId} className="member-row">
              <span className="member-name">
                <span className="muted">{publishedAtLabel(revision.createdAt)}</span>
                <span className="muted">
                  {revision.fileCount} {revision.fileCount === 1 ? 'file' : 'files'}
                </span>
                {revision.isLive && <span className="badge">Live</span>}
                {revision.isPending && <span className="badge">Awaiting Verification</span>}
              </span>
              <div className="member-actions">
                {!revision.isLive && !revision.isPending && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      rollback.mutate({ userId: member.userId, revisionId: revision.revisionId })
                    }
                  >
                    Roll back to this
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
