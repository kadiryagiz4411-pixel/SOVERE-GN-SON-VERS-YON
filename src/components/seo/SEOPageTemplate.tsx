import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Crown, ArrowRight, CheckCircle, AlertTriangle, Target,
  BarChart3, Zap, Shield, Users, TrendingUp, Lock,
} from 'lucide-react';
import { SEOHead } from '@/components/seo/SEOHead';
import { CompanyData, RoleData, getRelatedCompaniesForRole, getRelatedRolesForCompany } from '@/lib/seoData';
import { APP_DOMAIN } from '@/lib/plans';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';

interface SEOPageTemplateProps {
  type: 'get-hired' | 'resume-for' | 'ats-checker' | 'how-to-get' | 'best-resume';
  company?: CompanyData;
  role?: RoleData;
}

const difficultyColor = (score: number) => {
  if (score >= 90) return 'text-red-500';
  if (score >= 75) return 'text-orange-500';
  if (score >= 60) return 'text-amber-500';
  return 'text-green-500';
};

const difficultyLabel = (score: number) => {
  if (score >= 90) return 'Higher sample difficulty';
  if (score >= 75) return 'Elevated sample difficulty';
  if (score >= 60) return 'Moderate sample difficulty';
  return 'Lower sample difficulty';
};

export const SEOPageTemplate = ({ type, company, role }: SEOPageTemplateProps) => {
  const navigate = useNavigate();

  // ---- Dynamic content per page type ----
  const getContent = () => {
    switch (type) {
      case 'get-hired':
        return {
          title: `Prepare Your Application for ${company?.name}`,
          metaTitle: `Application Guide for ${company?.name} | Sovereign`,
          metaDescription: `Use Sovereign to compare your CV with a ${company?.name} job posting, see where it can be improved and draft your application. Advisory estimates only; Sovereign is not affiliated with ${company?.name} and no outcome is guaranteed.`,
          headline: `Tailor Your Application for ${company?.name}`,
          subheadline: `Sovereign helps you compare your own CV with the job posting, spot missing keywords and draft a tailored application that you review yourself. It has no access to ${company?.name}'s hiring data and cannot predict their decision.`,
          cta: `Analyze My ${company?.name} Application`,
          keywords: `${company?.name} job application tips, ${company?.name} application preparation, ${company?.name} interview preparation, ${company?.name} resume`,
        };
      case 'resume-for':
        return {
          title: `${role?.name} Resume for ${company?.name} — AI Resume Optimizer`,
          metaTitle: `${role?.name} Resume for ${company?.name} | Sovereign`,
          metaDescription: `Tailor a ${role?.name} resume for a ${company?.name} job posting with AI-assisted keyword analysis and improvement suggestions. Advisory estimates only; Sovereign is not affiliated with ${company?.name}.`,
          headline: `Tailor a ${role?.name} Resume for ${company?.name}`,
          subheadline: `Compare your own resume with a ${company?.name} job posting, see missing keywords and get improvement suggestions. Sovereign has no access to ${company?.name}'s systems or hiring data; the result is an advisory estimate.`,
          cta: 'Optimize My Resume Now',
          keywords: `${company?.name} ${role?.name} resume, ${role?.name} resume tips, ${company?.name} ATS optimization, ${role?.name} resume keywords`,
        };
      case 'ats-checker':
        return {
          title: `ATS Compatibility Check for ${role?.name} Resumes`,
          metaTitle: `ATS Resume Checker for ${role?.name} | Sovereign`,
          metaDescription: `Compare your own ${role?.name} resume with a job text. Sovereign shows an advisory ATS compatibility estimate and suggests what you may want to review. No employer outcome is guaranteed.`,
          headline: `Check How Your ${role?.name} Resume Reads to an ATS`,
          subheadline: `Sovereign's ATS compatibility check compares your resume with a job text and suggests specific improvements for the ${role?.name} role. The score is an advisory estimate, not a prediction of any employer's decision.`,
          cta: 'Check My ATS Score Now',
          keywords: `ATS resume checker ${role?.name}, ATS optimization ${role?.name}, resume scanner, ATS keywords ${role?.name}`,
        };
      case 'how-to-get':
        return {
          title: `How to Get a Job at ${company?.name} — Complete 2025 Guide`,
          metaTitle: `How to Get a Job at ${company?.name} in 2025 | Sovereign`,
          metaDescription: `A practical checklist for preparing a job application to ${company?.name}: read the posting closely, match your CV to it and draft a tailored cover letter. Not affiliated with ${company?.name}; no outcome is guaranteed.`,
          headline: `Preparing a Job Application to ${company?.name}`,
          subheadline: `Tailor your CV and cover letter to the specific posting. Sovereign helps you compare your documents with the job text; the employer makes its own decisions.`,
          cta: `Start My ${company?.name} Strategy`,
          keywords: `how to get a job at ${company?.name}, ${company?.name} hiring process 2025, ${company?.name} interview process, ${company?.name} application tips`,
        };
      case 'best-resume':
        return {
          title: `Best Resume for ${role?.name} in 2025 — AI-Optimized Template`,
          metaTitle: `Best ${role?.name} Resume 2025 | Sovereign`,
          metaDescription: `Draft and review a ${role?.name} resume with Sovereign. Keyword and structure suggestions are advisory. No interview outcome is guaranteed.`,
          headline: `Prepare a ${role?.name} resume you can review`,
          subheadline: `Sovereign can suggest keywords and structure for a ${role?.name} resume. You review the draft. The suggestions are not a promise of an interview.`,
          cta: 'Generate My Best Resume',
          keywords: `best ${role?.name} resume, ${role?.name} resume template 2025, ${role?.name} resume examples, ${role?.name} resume format`,
        };
    }
  };

  const content = getContent();
  if (!content) return null;

  const relatedCompanies = role ? getRelatedCompaniesForRole(role.slug) : [];
  const relatedRoles = company ? getRelatedRolesForCompany(company.slug) : [];

  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        headline: content.headline,
        description: content.metaDescription,
        publisher: {
          '@type': 'Organization',
          name: 'Sovereign',
          url: APP_DOMAIN,
        },
        datePublished: '2025-01-01',
        dateModified: new Date().toISOString().slice(0, 10),
      },
      {
        '@type': 'FAQPage',
        mainEntity: [
          {
            '@type': 'Question',
            name: company ? `Does Sovereign know how competitive ${company.name} hiring is?` : `Does Sovereign publish competitiveness statistics for a ${role?.name} role?`,
            acceptedAnswer: {
              '@type': 'Answer',
              text: company
                ? `Sovereign has no access to ${company.name}'s hiring data and publishes no statistics about it. Tailor your application to the specific job posting and review every document yourself; no outcome is guaranteed.`
                : `Sovereign has no verified statistics about how competitive any particular role is. Tailor your application to the specific job posting; no outcome is guaranteed.`,
            },
          },
          {
            '@type': 'Question',
            name: 'How does Sovereign help improve my application?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Sovereign reads the job post, writes the application in your voice, scores it, and tells you what to fix before you hit send.',
            },
          },
          {
            '@type': 'Question',
            name: 'What is an ATS score and why does it matter?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'An ATS (Applicant Tracking System) score measures how well your resume passes automated filtering systems. It is an advisory estimate: employers use their own systems and make their own decisions, and no outcome is guaranteed.',
            },
          },
        ],
      },
    ],
  };

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title={content.metaTitle}
        description={content.metaDescription}
        canonical={`${APP_DOMAIN}${window.location.pathname}`}
        schema={schema}
        keywords={content.keywords}
      />
      <Header />

      <main>
        {/* ===== HERO ===== */}
        <section className="relative py-16 md:py-24 overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-primary/5 via-background to-amber-500/5" />
          <div className="container mx-auto px-4 relative">
            <div className="max-w-3xl mx-auto text-center">
              {company && (
                <Badge className="mb-4 bg-primary/10 text-primary border-primary/20">
                  {company.name} · {company.industry} · {company.headquarters}
                </Badge>
              )}
              {role && !company && (
                <Badge className="mb-4 bg-primary/10 text-primary border-primary/20">
                  {role.name}
                </Badge>
              )}

              <h1 className="text-3xl md:text-5xl font-bold text-foreground leading-tight mb-4">
                {content.headline}
              </h1>
              <p className="text-lg text-muted-foreground mb-8 max-w-2xl mx-auto">
                {content.subheadline}
              </p>

              {/* Score Demo Mock */}
              <div className="bg-card border border-border rounded-2xl p-6 mb-8 max-w-lg mx-auto text-left shadow-lg">
                <div className="flex items-center justify-between mb-4">
                  <span className="text-sm font-medium text-muted-foreground">Advisory fit estimate</span>
                  <Badge className="bg-amber-500/20 text-amber-600 border-amber-500/30">Live Preview</Badge>
                </div>
                <div className="flex items-center gap-4 mb-4">
                  <div className="text-5xl font-bold text-primary">62%</div>
                  <div>
                    <div className="text-sm font-medium text-foreground">Sample overlap</div>
                    <div className="text-xs text-muted-foreground">Illustration only. Not a percentile.</div>
                  </div>
                </div>
                <div className="space-y-2">
                  {[
                    { label: 'Keyword Match', value: 58, max: 100 },
                    { label: 'ATS Compatibility', value: 71, max: 100 },
                    { label: 'Experience Alignment', value: 65, max: 100 },
                  ].map((bar) => (
                    <div key={bar.label}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-muted-foreground">{bar.label}</span>
                        <span className="text-foreground font-medium">{bar.value}%</span>
                      </div>
                      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-primary to-amber-500 rounded-full"
                          style={{ width: `${bar.value}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    This sample is an advisory estimate for illustration. It is not a ranking against other applicants.
                  </p>
                </div>
              </div>

              <Button
                size="lg"
                variant="gold"
                className="text-base px-8 py-6"
                onClick={() => navigate('/auth?mode=signup')}
              >
                {content.cta}
                <ArrowRight className="ml-2 w-5 h-5" />
              </Button>
              <p className="text-xs text-muted-foreground mt-3">Free to start · No credit card required</p>
            </div>
          </div>
        </section>

        {/* Notice: Sovereign publishes no third-party hiring statistics. */}
        <section className="py-12 bg-muted/30">
          <div className="container mx-auto px-4 max-w-4xl">
            <h2 className="text-2xl font-bold text-foreground text-center mb-4">About this page</h2>
            <p className="text-sm text-muted-foreground text-center">
              Sovereign does not have access to any employer's hiring data and publishes no statistics about hiring outcomes. Company and product names are the property of their respective owners; Sovereign is not affiliated with or endorsed by them. Estimates produced by Sovereign are advisory and describe your own documents against a job text.
            </p>
          </div>
        </section>

        {/* ===== ATS KEYWORD INSIGHTS ===== */}
        {role && (
          <section className="py-12">
            <div className="container mx-auto px-4 max-w-4xl">
              <h2 className="text-2xl font-bold text-foreground mb-2">
                Critical Keywords for {role.name}
              </h2>
              <p className="text-muted-foreground mb-6">
                These are common keywords for this role. Employers use their own systems, and missing a keyword is not an automatic rejection.
              </p>
              <div className="grid md:grid-cols-2 gap-6">
                <div className="bg-card border border-border rounded-xl p-5">
                  <h3 className="font-semibold text-foreground mb-3 flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-green-500" />
                    Core Keywords
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {role.core_keywords.map((kw) => (
                      <span key={kw} className="text-xs px-2.5 py-1 bg-primary/10 text-primary rounded-full border border-primary/20">
                        {kw}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="bg-card border border-border rounded-xl p-5">
                  <h3 className="font-semibold text-foreground mb-3 flex items-center gap-2">
                    <Target className="w-4 h-4 text-amber-500" />
                    Skill Clusters
                  </h3>
                  <div className="space-y-2">
                    {role.skill_clusters.map((skill) => (
                      <div key={skill} className="flex items-center gap-2 text-sm text-muted-foreground">
                        <div className="w-1.5 h-1.5 rounded-full bg-primary" />
                        {skill}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ===== WHAT SOVEREIGN DOES ===== */}
        <section className="py-12 bg-muted/20">
          <div className="container mx-auto px-4 max-w-4xl">
            <h2 className="text-2xl font-bold text-foreground text-center mb-8">
              What Sovereign Analyzes For You
            </h2>
            <div className="grid md:grid-cols-3 gap-6">
              {[
                {
                  icon: BarChart3,
                  title: 'Advisory fit estimate',
                  desc: 'An advisory estimate from keyword match, experience alignment, ATS compatibility and role factors. It is not a probability of being hired.',
                  tier: 'Free',
                },
                {
                  icon: Zap,
                  title: 'Keyword Gap Analysis',
                  desc: 'Keywords from the job text that are not in your own CV. This is a document comparison, not a ranking against other applicants.',
                  tier: 'Pro',
                },
                {
                  icon: Crown,
                  title: 'Multi-Company Strategy',
                  desc: 'Adapt your application for multiple companies simultaneously. Strategic positioning simulation and pivot suggestions.',
                  tier: 'Elite',
                },
              ].map((item) => (
                <div key={item.title} className="bg-card border border-border rounded-xl p-5">
                  <div className="flex items-center justify-between mb-3">
                    <item.icon className="w-5 h-5 text-primary" />
                    <Badge variant="outline" className="text-[10px]">{item.tier}</Badge>
                  </div>
                  <h3 className="font-semibold text-foreground mb-2">{item.title}</h3>
                  <p className="text-sm text-muted-foreground">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ===== IMPROVEMENT GUIDE ===== */}
        <section className="py-12">
          <div className="container mx-auto px-4 max-w-4xl">
            <h2 className="text-2xl font-bold text-foreground mb-6">
              Resume Improvement Guide
              {company ? ` for ${company.name}` : role ? ` for ${role.name}` : ''}
            </h2>
            <div className="space-y-4">
              {[
                {
                  step: '01',
                  title: 'Match the exact job description language',
                  desc: 'ATS systems look for exact keyword matches. Paraphrasing reduces your score. Use the same terminology the job posting uses.',
                  impact: 'High',
                },
                {
                  step: '02',
                  title: 'Quantify every achievement with metrics',
                  desc: 'Vague claims are filtered out. "Improved performance" becomes "Improved API response time by 40%, reducing server load by 25%".',
                  impact: 'High',
                },
                {
                  step: '03',
                  title: 'Remove ATS-breaking formatting',
                  desc: 'Tables, headers, columns, and images break most ATS parsers. Use a clean single-column format with standard section headers.',
                  impact: 'Critical',
                },
                {
                  step: '04',
                  title: `Mirror ${company?.name || (role?.name ? `${role.name} role`  : 'company')} culture tone`,
                  desc: company
                    ? `${company.name} has a ${company.culture_tone_type} culture. Your application tone should reflect ${company.culture_tone_type === 'technical' ? 'precision, depth, and impact metrics' : company.culture_tone_type === 'startup' ? 'speed, ownership, and scrappiness' : 'structure, reliability, and scalability'}.`
                    : `Match the culture tone of companies you are targeting. Technical companies want precision. Startups want ownership. Corporate roles want structure.`,
                  impact: 'Medium',
                },
              ].map((item) => (
                <div key={item.step} className="flex gap-4 bg-card border border-border rounded-xl p-5">
                  <div className="text-3xl font-black text-primary/20 shrink-0">{item.step}</div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-semibold text-foreground">{item.title}</h3>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                        item.impact === 'Critical' ? 'bg-red-500/10 text-red-500' :
                        item.impact === 'High' ? 'bg-amber-500/10 text-amber-500' :
                        'bg-primary/10 text-primary'
                      }`}>
                        {item.impact}
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ===== MID-PAGE CTA ===== */}
        <section className="py-12 bg-gradient-to-r from-primary/10 to-amber-500/10 border-y border-border">
          <div className="container mx-auto px-4 text-center">
            <div className="flex items-center justify-center gap-2 mb-3">
              <AlertTriangle className="w-5 h-5 text-amber-500" />
              <span className="text-sm font-medium text-amber-600">
                Advisory estimates for your own documents; no outcome is guaranteed
              </span>
            </div>
            <h2 className="text-2xl font-bold text-foreground mb-3">
              Compare Your CV With the Job Posting
            </h2>
            <p className="text-muted-foreground mb-6">
              Sovereign gives you an advisory match estimate and improvement suggestions for your own CV.
            </p>
            <Button size="lg" variant="gold" onClick={() => navigate('/auth?mode=signup')}>
              Get My Free Score
              <ArrowRight className="ml-2 w-5 h-5" />
            </Button>
          </div>
        </section>

        {/* ===== INTERNAL LINKING ===== */}
        {(relatedCompanies.length > 0 || relatedRoles.length > 0) && (
          <section className="py-12">
            <div className="container mx-auto px-4 max-w-4xl">
              {relatedRoles.length > 0 && (
                <>
                  <h2 className="text-xl font-bold text-foreground mb-4">
                    Roles at {company?.name}
                  </h2>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
                    {relatedRoles.map((r) => (
                      <Link
                        key={r.slug}
                        to={`/resume-for/${company?.slug}/${r.slug}`}
                        className="bg-card border border-border rounded-lg p-3 text-sm font-medium text-foreground hover:border-primary/50 hover:bg-primary/5 transition-all"
                      >
                        {r.name}
                        <div className="text-xs text-muted-foreground mt-0.5">Compare your CV with this role</div>
                      </Link>
                    ))}
                  </div>
                </>
              )}
              {relatedCompanies.length > 0 && role && (
                <>
                  <h2 className="text-xl font-bold text-foreground mb-4">
                    Top Companies Hiring {role.name}s
                  </h2>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {relatedCompanies.map((c) => (
                      <Link
                        key={c.slug}
                        to={`/get-hired-at/${c.slug}`}
                        className="bg-card border border-border rounded-lg p-3 text-sm font-medium text-foreground hover:border-primary/50 hover:bg-primary/5 transition-all"
                      >
                        {c.name}
                      </Link>
                    ))}
                  </div>
                </>
              )}
            </div>
          </section>
        )}

        {/* ===== FINAL CTA ===== */}
        <section className="py-16 bg-card border-t border-border">
          <div className="container mx-auto px-4 text-center max-w-2xl">
            <Crown className="w-10 h-10 text-amber-500 mx-auto mb-4" />
            <h2 className="text-2xl font-bold text-foreground mb-3">
              Compare your CV with a job posting
            </h2>
            <p className="text-muted-foreground mb-6">
              Use Sovereign to compare your CV with a job posting and draft a tailored application.
              Free to start — no credit card required.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Button size="lg" variant="gold" onClick={() => navigate('/auth?mode=signup')}>
                {content.cta}
                <ArrowRight className="ml-2 w-4 h-4" />
              </Button>
              <Button size="lg" variant="outline" onClick={() => navigate('/pricing')}>
                View Pricing
              </Button>
            </div>
            <div className="flex items-center justify-center gap-6 mt-6 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><CheckCircle className="w-3 h-3 text-green-500" />Advisory fit estimate</span>
              <span className="flex items-center gap-1"><CheckCircle className="w-3 h-3 text-green-500" />No credit card</span>
              <span className="flex items-center gap-1"><CheckCircle className="w-3 h-3 text-green-500" />30-second analysis</span>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
};
