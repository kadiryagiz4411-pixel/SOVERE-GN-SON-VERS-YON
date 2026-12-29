/**
 * Deterministic request preparation for existing Sovereign generation routes.
 * Does not call the network, deduct credits, or invent candidate facts.
 */
(function (root) {
  const LIMITS = {
    proposalCv: 6000,
    generateCv: 10000,
    cvJob: 5000,
    proposalJob: 8000,
  };

  const CV_RANK = [
    { rank: 1, test: /^(work experience|professional experience|experience|employment history|iş deneyimi|deneyim)$/i },
    { rank: 2, test: /^(skills|technical skills|yetenekler|beceriler)$/i },
    { rank: 3, test: /^(education|eğitim|egitim)$/i },
    { rank: 4, test: /^(certifications|certificates|sertifikalar)$/i },
    { rank: 5, test: /^(projects|projeler)$/i },
    { rank: 6, test: /^(professional summary|summary|profile|özet|ozet)$/i },
  ];

  const JOB_RANK = [
    { rank: 1, test: /^(responsibilities|what you.?ll do|the role|sorumluluklar)$/i },
    { rank: 2, test: /^(requirements|qualifications|must have|what you.?ll need|gereksinimler|nitelikler)$/i },
    { rank: 3, test: /^(preferred qualifications|nice to have|preferred|tercih edilen)$/i },
    { rank: 4, test: /^(how to apply|application instructions|application|başvuru)$/i },
    { rank: 5, test: /^(job description|about the role|project description|scope of work|deliverables|proje)$/i },
  ];

  function clean(value) {
    return String(value || '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').trim();
  }

  function headingRank(line, ranks) {
    const label = String(line || '').replace(/:$/, '').trim();
    const found = ranks.find((item) => item.test.test(label));
    return found ? found.rank : 0;
  }

  function splitSections(text, ranks) {
    const lines = clean(text).split('\n');
    const sections = [{ rank: 0, title: '', lines: [] }];
    for (const raw of lines) {
      const line = raw.trimEnd();
      const rank = headingRank(line.trim(), ranks);
      if (rank) {
        sections.push({ rank, title: line.trim(), lines: [] });
        continue;
      }
      sections[sections.length - 1].lines.push(line);
    }
    return sections.filter((section) => section.title || section.lines.some((line) => line.trim()));
  }

  function sectionText(section) {
    return [section.title, ...section.lines].filter((line, index) => index === 0 || line.trim() || section.lines.length).join('\n').trim();
  }

  function takeLines(text, budget) {
    const kept = [];
    let used = 0;
    for (const line of String(text || '').split('\n')) {
      const next = used + line.length + (kept.length ? 1 : 0);
      if (next > budget) break;
      kept.push(line);
      used = next;
    }
    return kept.join('\n').trim();
  }

  function takePrefix(text, budget) {
    const lines = takeLines(text, budget);
    if (lines) return lines;
    const source = String(text || '').trim();
    if (!source || budget < 24) return '';
    return source.slice(0, budget).trim();
  }

  function sortRank(section) {
    if (section.rank === 0) return 0;
    return section.rank || 8;
  }

  function reserveFor(rank, bodyLength, remaining) {
    if (rank === 0) return Math.min(bodyLength, 500, remaining);
    if (rank === 1) return Math.min(bodyLength, Math.max(400, Math.floor(remaining * 0.45)), remaining);
    if (rank === 2) return Math.min(bodyLength, 700, remaining);
    if (rank === 3) return Math.min(bodyLength, 500, remaining);
    if (rank === 4) return Math.min(bodyLength, 300, remaining);
    return 0;
  }

  function fitWithNote(assembled, note, limit) {
    const suffix = `\n\n${note}`;
    if (`${assembled}${suffix}`.length <= limit) return `${assembled}${suffix}`;
    const body = takePrefix(assembled, Math.max(0, limit - suffix.length));
    return `${body}${suffix}`.slice(0, limit);
  }

  function prepareText(text, limit, ranks, note) {
    const source = clean(text);
    if (source.length <= limit) return { text: source, truncated: false, omitted: [] };
    const sections = splitSections(source, ranks);
    const items = sections
      .map((section, index) => ({
        section,
        index,
        body: sectionText(section),
        rank: sortRank(section),
      }))
      .filter((item) => item.body);
    const ordered = [...items].sort((a, b) => a.rank - b.rank || a.index - b.index);
    const reservedNote = Math.min(Math.max(0, limit - 80), note.length + 220);
    let remaining = Math.max(0, limit - reservedNote);
    const reserved = new Map();
    for (const item of ordered) {
      const want = reserveFor(item.rank, item.body.length, remaining);
      if (!want) continue;
      const slice = takePrefix(item.body, want);
      if (!slice) continue;
      reserved.set(item.index, slice);
      remaining -= slice.length + 2;
    }
    const chosen = new Map();
    const omitted = [];
    for (const item of ordered) {
      const already = reserved.get(item.index) || '';
      if (already === item.body) {
        chosen.set(item.index, item.body);
        continue;
      }
      const grown = takePrefix(item.body, remaining + already.length) || already;
      if (grown) {
        chosen.set(item.index, grown);
        remaining = Math.max(0, remaining + already.length - grown.length - 2);
        if (grown !== item.body) omitted.push(item.section.title || 'opening lines');
        continue;
      }
      omitted.push(item.section.title || 'additional lines');
    }
    const assembled = sections
      .map((_, index) => chosen.get(index))
      .filter(Boolean)
      .join('\n\n')
      .trim();
    const omittedNote = omitted.length ? ` Shortened or omitted: ${[...new Set(omitted)].join(', ')}.` : '';
    const textOut = fitWithNote(assembled, `${note}${omittedNote}`, limit);
    return { text: textOut, truncated: true, omitted };
  }

  function prepareCvText(text, limit) {
    return prepareText(
      text,
      limit,
      CV_RANK,
      '[CV text shortened to the server limit. Work experience, skills, and education were kept first. No missing details were invented.]',
    );
  }

  function prepareJobText(text, limit) {
    return prepareText(
      text,
      limit,
      JOB_RANK,
      '[Opportunity text shortened to the server limit. Responsibilities and required qualifications were kept first. No missing details were invented.]',
    );
  }

  function buildCvPayload(input) {
    const improve = input?.action === 'improve-cv';
    const cv = prepareCvText(input?.cvText, LIMITS.generateCv);
    const job = improve ? { text: '', truncated: false, omitted: [] } : prepareJobText(input?.jobDescription, LIMITS.cvJob);
    return {
      payload: {
        mode: 'optimize',
        targetRole: improve ? '' : String(input?.targetRole || ''),
        targetCompany: improve ? '' : String(input?.targetCompany || ''),
        jobDescription: job.text,
        existingCvText: cv.text,
      },
      truncated: cv.truncated || job.truncated,
      omitted: [...cv.omitted, ...job.omitted],
    };
  }

  function buildProposalPayload(input) {
    let jobSource = clean(input?.jobDescription);
    for (const part of [input?.budget, input?.location, input?.company, input?.title]) {
      const value = clean(part);
      if (!value || jobSource.toLowerCase().includes(value.toLowerCase())) continue;
      jobSource = `${value}\n\n${jobSource}`.trim();
    }
    const job = prepareJobText(jobSource, LIMITS.proposalJob);
    const cv = prepareCvText(input?.cvText, LIMITS.proposalCv);
    return {
      payload: {
        jobDescription: job.text,
        cvText: cv.text,
        pageUrl: String(input?.pageUrl || ''),
        userProfile: {
          skills: Array.isArray(input?.skills) ? input.skills.slice(0, 16) : [],
          experience: String(input?.experience || ''),
          hourly_rate: input?.hourlyRate || '',
        },
        deliverables: (input?.deliverables || []).map((item) => String(item || '').trim()).filter((item) => item.length >= 8).slice(0, 5),
      },
      truncated: cv.truncated || job.truncated,
      omitted: [...cv.omitted, ...job.omitted],
    };
  }

  function readGeneratedText(data, keys) {
    for (const key of keys || []) {
      const value = String(data?.[key] || '').trim();
      if (value.length >= 40) return value;
    }
    return '';
  }

  function classifyGenerationError(message) {
    const text = String(message || 'Generation failed.');
    if (/session expired|sign in/i.test(text)) return 'Session expired. Sign in on Sovereign.';
    if (/credit|entitle|plan|402|403|insufficient/i.test(text)) {
      return 'Insufficient credits or entitlement. Sovereign checks access on the server.';
    }
    return text;
  }

  function interpretGenerationReply(reply, keys) {
    if (!reply || reply.success !== true) {
      return { ok: false, text: '', error: classifyGenerationError(reply?.error || 'Generation failed.') };
    }
    const text = readGeneratedText(reply.data, keys);
    if (!text) return { ok: false, text: '', error: 'Sovereign returned no document text.' };
    return { ok: true, text, error: '' };
  }

  function generationStillCurrent(startedSeq, currentSeq, startedAccount, currentAccount) {
    return Number(startedSeq) === Number(currentSeq)
      && String(startedAccount || '') === String(currentAccount || '');
  }

  const api = {
    LIMITS,
    prepareCvText,
    prepareJobText,
    buildCvPayload,
    buildProposalPayload,
    readGeneratedText,
    classifyGenerationError,
    interpretGenerationReply,
    generationStillCurrent,
  };
  root.SovereignGeneration = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
