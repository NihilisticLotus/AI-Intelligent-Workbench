import { useEffect, useState } from 'react';
import { WorkspaceFileReviews, WorkspaceFileReviewResult, type WorkspaceFileReviewBody } from '@aic/protocol';
import { api } from '../state/app';
import { formatApiError } from './ui';

const reviewPath = (taskId: string) => '/tasks/' + encodeURIComponent(taskId) + '/changes/reviews';

export function readFileReviews(taskId: string) {
  return api.request('GET', reviewPath(taskId), { parse: WorkspaceFileReviews });
}
export function writeFileReview(taskId: string, body: WorkspaceFileReviewBody) {
  return api.request('PUT', reviewPath(taskId), { body, parse: WorkspaceFileReviewResult });
}

export function useFileReviewMarks(taskId: string, scope: string | null) {
  const [reload, setReload] = useState(0);
  const key = scope === null ? null : JSON.stringify([taskId, scope, reload]);
  const [reply, setReply] = useState<{ key: string; items?: WorkspaceFileReviews['items']; error?: string } | null>(null);
  const [action, setAction] = useState<{ path: string; busy: boolean; error?: string } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void readFileReviews(taskId).then(value => { if (live) setReply({ key, items: value.items }); })
      .catch(error => { if (live) setReply({ key, error: formatApiError(error) }); });
    return () => { live = false; };
  }, [taskId, key]);
  async function change(body: WorkspaceFileReviewBody) {
    if (action?.busy) return;
    setAction({path: body.path, busy:true});
    try {
      await writeFileReview(taskId, body);
      setAction(null);
      setReload(value => value + 1);
    } catch (error) {
      setAction({ path:body.path, busy:false, error:formatApiError(error) });
    }
  }
  return { current: key !== null && key === reply?.key ? reply : null, action, change, clearError: () => setAction(null) };
}
