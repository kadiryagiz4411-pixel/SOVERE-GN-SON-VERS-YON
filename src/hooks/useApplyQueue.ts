import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { STARTUP_TIMEOUT_MS, withTimeout } from '@/lib/withTimeout';
import {
  APPLY_QUEUE_PAGE_SIZE,
  appendApplyQueuePage,
  applyQueueCursorFilter,
  sortApplyQueueRows,
} from '@/lib/applyQueuePage';

export const APPLY_QUEUE_QUERY_KEY = 'applyQueue';

export interface ApplyQueueItem {
  id: string;
  job_title: string;
  company: string;
  platform: string;
  budget: string;
  job_url: string;
  job_description: string;
  match_score: number;
  acceptance_probability: number;
  match_reasoning: string[];
  rejection_reason: string | null;
  generated_proposal: string;
  status: string;
  user_notes: string;
  skills_matched: string[];
  competition_level: string;
  client_quality_score: number;
  urgency: string;
  batch_id: string;
  scanned_at: string;
  created_at: string;
}

function sortQueue(rows: ApplyQueueItem[]): ApplyQueueItem[] {
  return sortApplyQueueRows(rows);
}

async function fetchApplyQueuePage(
  userId: string,
  cursor: ApplyQueueItem | null,
): Promise<{ rows: ApplyQueueItem[]; hasMore: boolean } | null> {
  let request = supabase
    .from('apply_queue')
    .select('*')
    .eq('user_id', userId)
    .order('match_score', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(APPLY_QUEUE_PAGE_SIZE);
  if (cursor) request = request.or(applyQueueCursorFilter(cursor));

  const ranked = await withTimeout(
    request,
    STARTUP_TIMEOUT_MS,
    { data: null, error: { message: 'timeout' } },
  );

  if (!ranked.error && Array.isArray(ranked.data)) {
    const rows = sortQueue(ranked.data as unknown as ApplyQueueItem[]);
    return { rows, hasMore: rows.length === APPLY_QUEUE_PAGE_SIZE };
  }
  console.warn('[Apply Queue] ranked fetch skipped', ranked.error?.message);

  if (cursor) return null;

  const plain = await withTimeout(
    supabase
      .from('apply_queue')
      .select('*')
      .eq('user_id', userId)
      .limit(APPLY_QUEUE_PAGE_SIZE),
    STARTUP_TIMEOUT_MS,
    { data: null, error: { message: 'timeout' } },
  );

  if (plain.error) {
    console.warn('[Apply Queue] fallback fetch skipped', plain.error.message);
    return null;
  }
  const rows = sortQueue((plain.data ?? []) as unknown as ApplyQueueItem[]);
  return { rows, hasMore: false };
}

async function fetchApplyQueueWindow(
  userId: string,
  pageCount: number,
): Promise<{ rows: ApplyQueueItem[]; hasMore: boolean } | null> {
  let rows: ApplyQueueItem[] = [];
  let cursor: ApplyQueueItem | null = null;
  let hasMore = false;
  const pages = Math.max(1, pageCount);
  for (let page = 0; page < pages; page += 1) {
    const next = await fetchApplyQueuePage(userId, cursor);
    if (!next) return null;
    rows = page === 0 ? next.rows : appendApplyQueuePage(rows, next.rows);
    hasMore = next.hasMore;
    if (!next.rows.length || !next.hasMore) break;
    cursor = rows[rows.length - 1] ?? null;
  }
  return { rows, hasMore };
}

export function useApplyQueue(userId: string | undefined | null) {
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => [APPLY_QUEUE_QUERY_KEY, userId || 'anon'] as const,
    [userId],
  );
  const pageCountRef = useRef(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  useEffect(() => {
    pageCountRef.current = 1;
    setHasMore(false);
    setLoadingMore(false);
    setLoadMoreError(null);
  }, [userId]);

  const query = useQuery({
    queryKey,
    queryFn: async () => {
      try {
        const next = await fetchApplyQueueWindow(String(userId), pageCountRef.current);
        if (next) {
          setHasMore(next.hasMore);
          return next.rows;
        }
        const cached = queryClient.getQueryData<ApplyQueueItem[]>(queryKey);
        return Array.isArray(cached) ? cached : [];
      } catch (err) {
        console.warn('[Apply Queue] refresh skipped', err);
        const cached = queryClient.getQueryData<ApplyQueueItem[]>(queryKey);
        return Array.isArray(cached) ? cached : [];
      }
    },
    enabled: Boolean(userId),
    staleTime: 15_000,
    placeholderData: (previous) => previous,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 15_000,
    retry: false,
  });

  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`apply-queue-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'apply_queue',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey });
        },
      )
      .subscribe();

    const onFocus = () => {
      void queryClient.invalidateQueries({ queryKey });
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      void supabase.removeChannel(channel);
    };
  }, [userId, queryClient, queryKey]);

  const loadMore = async () => {
    if (!userId || loadingMore || !hasMore) return;
    const current = queryClient.getQueryData<ApplyQueueItem[]>(queryKey) ?? query.data ?? [];
    const cursor = current[current.length - 1];
    if (!cursor) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const next = await fetchApplyQueuePage(String(userId), cursor);
      if (!next) {
        setLoadMoreError('More opportunities could not be loaded. The current list was kept.');
        return;
      }
      const merged = appendApplyQueuePage(current, next.rows);
      queryClient.setQueryData(queryKey, merged);
      pageCountRef.current += 1;
      setHasMore(next.hasMore && next.rows.length > 0);
    } catch (err) {
      console.warn('[Apply Queue] load more failed', err);
      setLoadMoreError('More opportunities could not be loaded. The current list was kept.');
    } finally {
      setLoadingMore(false);
    }
  };

  return {
    items: query.data ?? [],
    loading: query.isLoading,
    refreshing: query.isFetching,
    error: query.error,
    hasMore,
    loadingMore,
    loadMoreError,
    loadMore,
    refresh: () => query.refetch(),
    invalidate: () => queryClient.invalidateQueries({ queryKey }),
  };
}
