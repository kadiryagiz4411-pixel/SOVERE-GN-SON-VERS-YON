/**
 * POST /api/extension/auto-fill-payload
 * Builds a fill payload for a signed-in caller. It does not submit forms.
 */
import { preflight, json, readJsonBody } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { sanitizeAiText } from '../_lib/sanitize.js';
import { authenticateRequest } from '../_lib/authUser.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };

function sanitize(raw: string): string {
  return sanitizeAiText(raw);
}

type ActionType = 'UPWORK_COVER_LETTER' | 'LINKEDIN_INMAIL' | 'GMAIL_OUTREACH';

function inferAction(sourceUrl = ''): ActionType {
  const u = sourceUrl.toLowerCase();
  if (u.includes('upwork')) return 'UPWORK_COVER_LETTER';
  if (u.includes('linkedin')) return 'LINKEDIN_INMAIL';
  return 'GMAIL_OUTREACH';
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const auth = await authenticateRequest(req);
  if (auth.kind === 'none' || auth.kind === 'invalid') {
    return json({ error: 'Sign in required' }, 401);
  }
  if (auth.kind === 'unavailable') {
    return json({ error: 'Authentication is temporarily unavailable' }, 503);
  }
  if (!auth.emailConfirmed) {
    return json({ error: 'Confirm your email before using this feature.' }, 403);
  }

  try {
    const body = await readJsonBody<{
      actionType?: ActionType;
      sourceUrl?: string;
      recipientName?: string;
      jobTitle?: string;
      painPoint?: string;
      skills?: string[];
      calendlyUrl?: string;
      draft?: string;
    }>(req);

    const actionType = body.actionType || inferAction(body.sourceUrl);
    const name = body.recipientName || 'there';
    const title = body.jobTitle || 'this role';
    const pain = body.painPoint || title;
    const skill = (body.skills && body.skills[0]) || 'the stack you listed';
    const calendly = body.calendlyUrl ? `\n\nBook a time: ${body.calendlyUrl}` : '';

    const rawBody = body.draft
      || (actionType === 'UPWORK_COVER_LETTER'
        ? `${pain} is the actual blocker. I would ship a first pass with ${skill} this week and iterate from there.`
        : `Hi ${name},\n\nYour ${title} brief stood out. I can cover ${pain} with ${skill}.${calendly}`);

    return json({
      recipientName: name,
      subjectLine: actionType === 'UPWORK_COVER_LETTER' ? title : `Quick note on ${title}`,
      bodyText: sanitize(rawBody),
      actionType,
    });
  } catch (err) {
    return json({ error: (err as Error).message || 'payload failed' }, 500);
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
