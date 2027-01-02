/**
 * Deterministic Fiverr gig review. Feedback uses only the fields the user typed.
 * It does not predict ranking, sales, impressions, or conversion.
 */

export const GIG_LIMITS = {
  titleMax: 120,
  descriptionMax: 4000,
  categoryMax: 80,
  audienceMax: 160,
  keywordsMax: 200,
  /** Published Fiverr help guidance at the time of writing. Confirm the current limit in the gig editor. */
  publishedTitleMax: 80,
  publishedTitleCardHint: 50,
  publishedDescriptionMax: 1200,
} as const;

export interface GigIssue {
  id: 'clarity' | 'specificity' | 'readability' | 'relevance' | 'limits';
  title: string;
  detail: string;
}

export interface GigReview {
  issues: GigIssue[];
  improvements: string[];
  suggestedTitle: string;
  suggestedDescription: string;
  notes: string[];
}

export type GigValidation = {
  ok: boolean;
  error?: string;
  title?: string;
  description?: string;
  category?: string;
  audience?: string;
  keywords?: string[];
};

function clean(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.replace(/\r\n/g, '\n').trim();
}

function malformed(text: string): boolean {
  if (text.includes('\u0000')) return true;
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code < 32 && char !== '\n' && char !== '\t') return true;
  }
  return false;
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9+#]+/i).filter((word) => word.length >= 3);
}

export function validateGigInput(input: {
  title?: unknown;
  description?: unknown;
  category?: unknown;
  audience?: unknown;
  keywords?: unknown;
}): GigValidation {
  const title = clean(input.title);
  const description = clean(input.description);
  const category = clean(input.category);
  const audience = clean(input.audience);
  const keywordText = clean(input.keywords ?? '') ?? '';
  if (title == null || description == null || category == null || audience == null) {
    return { ok: false, error: 'Enter the gig title, description, category, and target audience as plain text.' };
  }
  if (!title || !description || !category || !audience) {
    return { ok: false, error: 'Title, description, category, and target audience are all required.' };
  }
  if ([title, description, category, audience, keywordText].some(malformed)) {
    return { ok: false, error: 'The text contains characters that cannot be reviewed. Paste plain text only.' };
  }
  if (title.length > GIG_LIMITS.titleMax) {
    return { ok: false, error: `The title is longer than ${GIG_LIMITS.titleMax} characters.` };
  }
  if (description.length > GIG_LIMITS.descriptionMax) {
    return { ok: false, error: `The description is longer than ${GIG_LIMITS.descriptionMax} characters.` };
  }
  if (category.length > GIG_LIMITS.categoryMax || audience.length > GIG_LIMITS.audienceMax) {
    return { ok: false, error: 'The category or audience text is too long.' };
  }
  if (keywordText.length > GIG_LIMITS.keywordsMax) {
    return { ok: false, error: `Keywords are longer than ${GIG_LIMITS.keywordsMax} characters.` };
  }
  if (description.length < 40 || words(description).length < 8) {
    return { ok: false, error: 'The description is too short to review. Describe the service in a few sentences.' };
  }
  const keywords = keywordText
    .split(/[,;\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);
  return { ok: true, title, description, category, audience, keywords };
}

function includesPhrase(haystack: string, needle: string): boolean {
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim()).filter(Boolean);
}

export function reviewGig(input: {
  title?: unknown;
  description?: unknown;
  category?: unknown;
  audience?: unknown;
  keywords?: unknown;
}): GigReview {
  const checked = validateGigInput(input);
  if (!checked.ok) throw new Error(checked.error || 'The gig could not be reviewed.');
  const title = checked.title || '';
  const description = checked.description || '';
  const category = checked.category || '';
  const audience = checked.audience || '';
  const keywords = checked.keywords || [];

  const issues: GigIssue[] = [];
  const improvements: string[] = [];
  const notes: string[] = [
    'Sovereign is not affiliated with Fiverr. This review does not predict ranking, sales, impressions, or orders.',
    `Fiverr’s public help pages have described an 80-character title limit, a suggestion to stay near 50 characters on gig cards, and a 1,200-character description limit. Confirm the current limits in your gig editor.`,
  ];

  if (title.length > GIG_LIMITS.publishedTitleMax) {
    issues.push({
      id: 'limits',
      title: 'Title may exceed the published limit',
      detail: `This title is ${title.length} characters. Fiverr’s help pages have described a maximum of ${GIG_LIMITS.publishedTitleMax}.`,
    });
    improvements.push('Shorten the title to the service a buyer can recognize immediately.');
  } else if (title.length > GIG_LIMITS.publishedTitleCardHint) {
    issues.push({
      id: 'clarity',
      title: 'Title may be cut off on a gig card',
      detail: `This title is ${title.length} characters. Fiverr has suggested keeping titles under ${GIG_LIMITS.publishedTitleCardHint} characters so they are less likely to be cut off.`,
    });
  }

  if (description.length > GIG_LIMITS.publishedDescriptionMax) {
    issues.push({
      id: 'limits',
      title: 'Description may exceed the published limit',
      detail: `This description is ${description.length} characters. Fiverr’s create-a-gig help page has described a ${GIG_LIMITS.publishedDescriptionMax}-character description.`,
    });
    improvements.push('Cut repeated sentences until the description fits the limit shown in your editor.');
  }

  const titleWords = words(title);
  if (titleWords.length < 4 || /\bhelp with\b/i.test(title) || /^(i will )?(help|service|work|gig)$/i.test(title)) {
    issues.push({
      id: 'specificity',
      title: 'Title is too vague',
      detail: 'A buyer cannot tell the specific service from this title.',
    });
    improvements.push('Name the service and, if it is already in your text, who it is for.');
  }

  if (!includesPhrase(title, category) && !words(category).some((word) => includesPhrase(title, word))) {
    issues.push({
      id: 'relevance',
      title: 'Title does not mention the category',
      detail: `The category you entered is “${category}”, and the title does not use those words.`,
    });
    improvements.push('If the category words are accurate, use them in the title. Do not add a category you do not offer.');
  }

  const missingKeywords = keywords.filter((keyword) => !includesPhrase(`${title} ${description}`, keyword));
  if (keywords.length > 0 && missingKeywords.length > 0) {
    issues.push({
      id: 'relevance',
      title: 'Target keywords are missing',
      detail: 'These keywords are not in the title or description you entered.',
    });
    improvements.push(`Use a keyword only where it truthfully describes the service: ${missingKeywords.join(', ')}.`);
  }

  const audienceWords = words(audience);
  if (audienceWords.length > 0 && !audienceWords.some((word) => includesPhrase(description, word))) {
    issues.push({
      id: 'relevance',
      title: 'Description does not speak to the audience',
      detail: `You named the audience as “${audience}”, but the description does not mention it.`,
    });
    improvements.push('Say who the service is for, using the audience you already entered.');
  }

  const longSentences = sentences(description).filter((sentence) => sentence.split(/\s+/).length > 32);
  if (longSentences.length > 0 || description === description.toUpperCase()) {
    issues.push({
      id: 'readability',
      title: 'Description is hard to scan',
      detail: longSentences.length > 0
        ? 'At least one sentence is long enough that a buyer has to re-read it.'
        : 'The description is written in capital letters.',
    });
    improvements.push('Split long sentences and use normal capitalization.');
  }

  const offerMarkers = ['include', 'deliver', 'revision', 'day', 'provide', 'need from you', "you'll get", 'you will get'];
  if (!offerMarkers.some((marker) => includesPhrase(description, marker))) {
    issues.push({
      id: 'clarity',
      title: 'Offer is unclear',
      detail: 'The description does not say what is included, what you need from the buyer, or how delivery works.',
    });
    improvements.push('Add only the delivery time, revisions, and inclusions you actually offer.');
  }

  let suggestedTitle = title.replace(/\s+/g, ' ');
  if (!/^i will\b/i.test(suggestedTitle) && suggestedTitle.length + 7 <= GIG_LIMITS.publishedTitleMax) {
    suggestedTitle = `I will ${suggestedTitle.charAt(0).toLowerCase()}${suggestedTitle.slice(1)}`;
  }
  if (suggestedTitle.length > GIG_LIMITS.publishedTitleMax) {
    suggestedTitle = suggestedTitle.slice(0, GIG_LIMITS.publishedTitleMax).replace(/\s+\S*$/, '').trim();
    notes.push('The suggested title was shortened to the published 80-character guidance. Check that it still names the service.');
  }

  const descriptionParts = [description.replace(/\n{3,}/g, '\n\n')];
  if (!audienceWords.some((word) => includesPhrase(description, word))) {
    descriptionParts.push(`[Add one sentence for ${audience}. Use only facts that are true for your service.]`);
  }
  if (!offerMarkers.some((marker) => includesPhrase(description, marker))) {
    descriptionParts.push('[State what the buyer receives, what you need from them, delivery time, and revisions. Do not invent a timeline.]');
  }
  if (missingKeywords.length > 0) {
    descriptionParts.push(`[If accurate, mention: ${missingKeywords.join(', ')}.]`);
  }

  if (issues.length === 0) {
    improvements.push('No structural problems were detected. Read the gig once more before you publish it.');
  }

  return {
    issues,
    improvements,
    suggestedTitle,
    suggestedDescription: descriptionParts.join('\n\n'),
    notes,
  };
}
