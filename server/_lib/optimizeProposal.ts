/**
 * Pro/Elite diagnosis cards. Invoked from generate-cv so Hobby stays under 12 functions.
 */
import { jsonNoStore } from './cors.js';
import { resolveRequestApiKey } from './openai.js';
import { AI_RESULT_META, heuristicFallbackMeta, templateFallbackMeta, type FallbackReason } from './fallbackMeta.js';
import { completeChatDetailed, parseJsonObject } from './complete.js';
import { sanitizeAiText, sanitizeDeep } from './sanitize.js';
import { HUMAN_JSON_SAMPLING, HUMAN_SAMPLING, HUMAN_WRITING_RULES, PROPOSAL_CLOSER_RULES } from './tone.js';
import { extractRequiredSkills, scoreOpportunity } from './matchScore.js';
import { languageLock, resolveOutputLanguage } from './outputLanguage.js';
import { finalizeGeneratedProposal } from './cvIntegrity.js';
import { safeErrorMessage } from './safeLog.js';

export type OptimizationType =
  | 'company-rewrite'
  | 'acceptance-score'
  | 'tone-optimization'
  | 'decision-maker'
  | 'outreach-messages'
  | 'full-strategy';

export const OPTIMIZE_TYPES: OptimizationType[] = [
  'company-rewrite',
  'acceptance-score',
  'tone-optimization',
  'decision-maker',
  'outreach-messages',
  'full-strategy',
];

function textOf(value: unknown, max = 8000): string {
  if (typeof value === 'string') return value.trim().slice(0, max);
  if (Array.isArray(value)) return value.map((item) => textOf(item, max)).filter(Boolean).join('\n').slice(0, max);
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    return textOf(rec.text ?? rec.content ?? rec.body ?? rec.proposal ?? rec.jobDescription, max);
  }
  return '';
}

function titleFrom(text: string): string {
  return String(text || '').split(/\n/)[0].replace(/[#*_`-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'this role';
}

function fallbackFor(type: OptimizationType, proposal: string, job: string) {
  const role = titleFrom(job || proposal);
  const skills = extractRequiredSkills(job || proposal);
  const scored = scoreOpportunity(
    { skills },
    role,
    job || proposal,
    '',
    skills,
    { documentComparison: true, documentText: proposal },
  );
  const score = scored.matchScore;
  const rewritten = sanitizeAiText(proposal) || sanitizeAiText(
    `I can take ${role} from a short diagnostic to a first visible milestone this week.`,
  );

  if (type === 'company-rewrite' || type === 'tone-optimization') return rewritten;

  if (type === 'acceptance-score') {
    return {
      score,
      strengths: scored.matchedSkills.slice(0, 3).map((s) => `Clear overlap on ${s}`),
      weaknesses: scored.missingSkills.slice(0, 3).map((s) => `The brief also asks for ${s}`),
      suggestions: ['Lead with one result', 'Name the first milestone and when they see it'],
      summary: `Advisory fit estimate ${score}%. This is a document comparison, not a probability of acceptance.`,
    };
  }

  if (type === 'decision-maker') {
    return {
      primaryDecisionMaker: {
        title: 'Hiring manager',
        department: 'The team that owns this brief',
        influence: 'Likely final yes on the first milestone',
        linkedInSearchTip: `Search the company plus "${role}" and filter current employees`,
      },
      secondaryStakeholders: [
        { title: 'Project lead', role: 'Reviews the first deliverable' },
        { title: 'Procurement / ops', role: 'May handle contracting' },
      ],
      companyInsights: {
        companyType: 'Not stated in the brief',
        hiringStyle: 'They will judge a first visible result more than a long pitch',
        redFlags: ['Vague scope', 'No named decision-maker'],
        greenFlags: ['A concrete first milestone can be proposed'],
      },
      outreachStrategy: `Write to the hiring manager with one result you can ship for ${role} in the first week.`,
    };
  }

  if (type === 'outreach-messages') {
    return {
      linkedInConnectionRequest: sanitizeAiText(`Working on ${role} briefs like yours. Happy to share a first-week plan.`).slice(0, 280),
      linkedInFollowUp: sanitizeAiText(`Thanks for connecting. I can start ${role} with a short diagnostic, then a first milestone you can review.`),
      coldEmail: {
        subject: `First-week plan for ${role}`,
        body: sanitizeAiText(`Hi — I read the brief for ${role}. I would start with one bottleneck and a result you can review in week one. If useful I can send that plan today.`),
      },
      followUpEmail: {
        subject: `Quick follow-up on ${role}`,
        body: sanitizeAiText(`Still around on ${role}. I can hold a first-week slot if timing is better later this month.`),
      },
      tips: ['Keep the first note under five sentences', 'Name one deliverable', 'Do not attach a long CV unasked'],
    };
  }

  return {
    overallAssessment: {
      fitScore: score,
      summary: `This brief is a ${score >= 70 ? 'strong' : score >= 50 ? 'workable' : 'thin'} fit if you lead with a first-week result.`,
      verdict: score >= 75 ? 'Strong Match' : score >= 60 ? 'Good Match' : score >= 45 ? 'Moderate Match' : 'Weak Match',
    },
    whyApplicationsFail: [
      { reason: 'Generic pitch with no first deliverable', howToAvoid: 'Name the first milestone and when they see it' },
      { reason: 'Tool list instead of a result', howToAvoid: 'Lead with one before/after from similar work' },
    ],
    differentiators: ['A diagnostic-first start', 'A reviewable first milestone'],
    riskFactors: [
      { risk: 'Scope creep in week one', mitigation: 'Agree the first deliverable in writing' },
    ],
    actionPlan: [
      { step: 1, action: 'Send a five-sentence note with the first milestone', timing: 'Today', priority: 'High' },
      { step: 2, action: 'Offer a 20-minute diagnostic', timing: 'This week', priority: 'Medium' },
    ],
    interviewPrep: {
      likelyQuestions: ['What would the first 30 days look like?', 'How have you done this before?'],
      questionsToAsk: ['What does a successful first week look like?', 'Who reviews the first deliverable?'],
      keyTalkingPoints: ['One comparable result', 'A named first milestone'],
    },
    salaryInsight: {
      estimatedRange: 'Confirm against the posted budget',
      negotiationTips: ['Anchor on the first milestone, not a monthly retainer'],
    },
    finalAdvice: 'Send a short note, not a deck. Ask for the first review date.',
  };
}

export function isOptimizeType(value: unknown): value is OptimizationType {
  return OPTIMIZE_TYPES.includes(String(value || '').toLowerCase() as OptimizationType);
}

export async function handleOptimizeProposalPost(body: Record<string, unknown>): Promise<Response> {
  const typeRaw = String(body.optimizationType || body.type || '').toLowerCase();
  const optimizationType = isOptimizeType(typeRaw) ? typeRaw : 'acceptance-score';
  const proposal = textOf(body.proposal ?? body.proposalHistory, 8000);
  const jobDescription = textOf(body.jobDescription ?? body.jobContext, 8000);
  const fallback = fallbackFor(optimizationType, proposal, jobDescription);

  // Canned text is a template; the acceptance score is an automatic estimate.
  const fallbackResponse = (reason: FallbackReason) => jsonNoStore({
    ...(optimizationType === 'acceptance-score' ? heuristicFallbackMeta(reason) : templateFallbackMeta(reason)),
    type: optimizationType,
    result: fallback,
  });

  const apiKey = resolveRequestApiKey(body);
  if (!apiKey) return fallbackResponse('ai_unavailable');

  const resolvedLanguage = resolveOutputLanguage(
    body.language || body.outputLanguage,
    jobDescription,
    proposal,
  );
  const lock = languageLock(resolvedLanguage.name, resolvedLanguage.code);
  const context = `PROPOSAL:\n${proposal || 'not provided'}\n\nJOB:\n${jobDescription || 'not provided'}`;
  try {
    if (optimizationType === 'company-rewrite' || optimizationType === 'tone-optimization') {
      const styleRaw = String(body.refinementStyle || body.tone || '').trim().toLowerCase();
      const styleDirective = styleRaw === 'shorten'
        ? 'Tighten the proposal to a crisp, concise version (roughly 35-45% shorter) while keeping the strongest factual evidence, deliverables, and closing next step.'
        : styleRaw === 'expand'
          ? 'Expand the proposal with a clearer step-by-step execution plan and concrete communication checkpoints, strictly using only facts already present in PROPOSAL or JOB (never invent credentials or metrics).'
          : styleRaw === 'executive'
            ? 'Refine the tone to concise, executive-level, outcome-focused language.'
            : styleRaw === 'warm'
              ? 'Refine the tone to warm, collaborative, and approachable while staying sharp and professional.'
              : styleRaw === 'direct'
                ? 'Refine the tone to direct, pragmatic, no-fluff operator language.'
                : 'Rewrite the proposal so it sounds like a senior operator talking to the buyer.';
      const generated = await completeChatDetailed(apiKey, {
        system: `${styleDirective} Keep all facts strictly faithful to PROPOSAL and JOB. Return ONLY the proposal text.
${PROPOSAL_CLOSER_RULES}
${HUMAN_WRITING_RULES}
${lock}`,
        user: context,
        temperature: HUMAN_SAMPLING.temperature,
        top_p: HUMAN_SAMPLING.top_p,
        maxTokens: 1100,
      });
      if (generated.finishReason === 'length') return fallbackResponse('ai_empty_output');
      const finalized = finalizeGeneratedProposal(sanitizeAiText(generated.text), proposal, jobDescription);
      if (finalized.ok === false) return fallbackResponse('ai_empty_output');
      return jsonNoStore({ success: true, ...AI_RESULT_META, type: optimizationType, result: finalized.proposal });
    }

    const schemaHint = optimizationType === 'acceptance-score'
      ? '{"score":0,"strengths":[],"weaknesses":[],"suggestions":[],"summary":""}'
      : optimizationType === 'decision-maker'
        ? '{"primaryDecisionMaker":{"title":"","department":"","influence":"","linkedInSearchTip":""},"secondaryStakeholders":[],"companyInsights":{"companyType":"","hiringStyle":"","redFlags":[],"greenFlags":[]},"outreachStrategy":""}'
        : optimizationType === 'outreach-messages'
          ? '{"linkedInConnectionRequest":"","linkedInFollowUp":"","coldEmail":{"subject":"","body":""},"followUpEmail":{"subject":"","body":""},"tips":[]}'
          : '{"overallAssessment":{"fitScore":0,"summary":"","verdict":""},"whyApplicationsFail":[],"differentiators":[],"riskFactors":[],"actionPlan":[],"interviewPrep":{"likelyQuestions":[],"questionsToAsk":[],"keyTalkingPoints":[]},"finalAdvice":""}';

    const generated = await completeChatDetailed(apiKey, {
      system: `Return ONLY JSON matching ${schemaHint}. ${HUMAN_WRITING_RULES} ${lock} No markdown.`,
      user: context,
      json: true,
      temperature: HUMAN_JSON_SAMPLING.temperature,
      top_p: HUMAN_JSON_SAMPLING.top_p,
      maxTokens: 1600,
    });
    if (generated.finishReason === 'length') return fallbackResponse('ai_empty_output');
    const parsed = parseJsonObject(generated.text);
    if (!Object.keys(parsed).length) return fallbackResponse('ai_empty_output');
    const listed = extractRequiredSkills(proposal);
    const scored = scoreOpportunity(
      { skills: listed },
      titleFrom(jobDescription || proposal),
      jobDescription || proposal,
      '',
      listed,
      { documentComparison: true, documentText: proposal },
    );
    if (optimizationType === 'acceptance-score') {
      parsed.score = scored.matchScore;
      parsed.summary = sanitizeAiText(textOf(parsed.summary, 600))
        || `Advisory fit estimate ${scored.matchScore}%. This is not a probability of acceptance.`;
    }
    if (optimizationType === 'full-strategy') {
      const assessment = parsed.overallAssessment && typeof parsed.overallAssessment === 'object'
        ? parsed.overallAssessment as Record<string, unknown>
        : {};
      assessment.fitScore = scored.matchScore;
      assessment.verdict = scored.matchScore >= 75 ? 'Strong Match' : scored.matchScore >= 60 ? 'Good Match' : scored.matchScore >= 45 ? 'Moderate Match' : 'Weak Match';
      parsed.overallAssessment = assessment;
    }
    return jsonNoStore({ success: true, ...AI_RESULT_META, type: optimizationType, result: sanitizeDeep(parsed) });
  } catch (error: unknown) {
    const err = error as { message?: string };
    console.error('optimize-proposal failed:', safeErrorMessage(err?.message || error));
    return fallbackResponse('ai_error');
  }
}
