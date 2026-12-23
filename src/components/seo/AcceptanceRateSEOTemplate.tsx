import { useNavigate, Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  ArrowRight, CheckCircle, Crown, Target, BarChart3,
  TrendingUp, Shield, Users, AlertTriangle, Zap, Lock,
} from 'lucide-react';
import { SEOHead } from '@/components/seo/SEOHead';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { APP_DOMAIN } from '@/lib/plans';
import { type CompanyData, type RoleData, getRelatedRolesForCompany, getRelatedCompaniesForRole, calculateAcceptanceScore } from '@/lib/seoData';

interface Props {
  company: CompanyData;
  role: RoleData;
}

const difficultyColor = (score: number) => {
  if (score >= 90) return 'text-red-500';
  if (score >= 75) return 'text-orange-500';
  if (score >= 60) return 'text-amber-500';
  return 'text-green-500';
};

export const AcceptanceRateSEOTemplate = ({ company, role }: Props) => {
  const navigate = useNavigate();

  // Demo score calculation
  const demoScore = calculateAcceptanceScore({
    keywordMatchPercent: 55,
    experienceAlignScore: 60,
    atsOptimizationPercent: 50,
    roleDifficulty: role.difficulty_index,
    companyCompetitiveness: company.hiring_competitiveness,
  });

  const metaTitle = `Application Match Estimate: ${role.name} at ${company.name} | Sovereign`;
  const metaDescription = `Estimate how well your resume matches a ${role.name} job posting at ${company.name}. Illustrative, advisory estimate only: Sovereign is not affiliated with ${company.name} and has no access to its hiring data.`;
  const keywords = `${company.name} ${role.name} application, ${company.name} job posting, ${role.name} CV match, ${company.name} application preparation`;

  const relatedRoles = getRelatedRolesForCompany(company.slug);
  const relatedCompanies = getRelatedCompaniesForRole(role.slug);

  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        headline: `Application Match Estimate: ${role.name} at ${company.name}`,
        description: metaDescription,
        publisher: { '@type': 'Organization', name: 'Sovereign', url: APP_DOMAIN },
        datePublished: '2025-06-01',
        dateModified: new Date().toISOString().slice(0, 10),
      },
      {
        '@type': 'FAQPage',
        mainEntity: [
          {
            '@type': 'Question',
            name: `Does Sovereign publish an acceptance rate for ${role.name} at ${company.name}?`,
            acceptedAnswer: {
              '@type': 'Answer',
              text: `Sovereign has no access to ${company.name}'s hiring data and cannot tell you its real acceptance rate. The score shown on this page is an illustrative estimate from generic factors; it is not a statement about ${company.name}'s hiring practices, and no outcome is guaranteed.`,
            },
          },
          {
            '@type': 'Question',
            name: `How can I compare my CV with a ${role.name} posting at ${company.name}?`,
            acceptedAnswer: {
              '@type': 'Answer',
              text: `You can compare your own CV with a ${role.name} job text, including keywords such as ${role.core_keywords.slice(0, 5).join(', ')}. Sovereign gives an advisory estimate. It cannot calculate whether ${company.name} will accept an application.`,
            },
          },
          {
            '@type': 'Question',
            name: 'How is the advisory fit estimate calculated?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Sovereign calculates an advisory match estimate using a weighted formula: Keyword Match (30%), Experience Alignment (30%), ATS Optimization (20%), Role Difficulty (10%), and a generic competitiveness factor (10%). It is an estimate to help you improve your application, not a prediction of an employer decision.',
            },
          },
        ],
      },
    ],
  };

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title={metaTitle}
        description={metaDescription}
        canonical={`${APP_DOMAIN}/acceptance-rate/${company.slug}/${role.slug}`}
        schema={schema}
        keywords={keywords}
      />
      <Header />

      <main>
        {/* Hero */}
        <section className="relative py-16 md:py-24 overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-primary/5 via-background to-red-500/5" />
          <div className="container mx-auto px-4 relative">
            <div className="max-w-3xl mx-auto text-center">
              <Badge className="mb-4 bg-primary/10 text-primary border-primary/20">
                {company.name} · {role.name} · {company.industry}
              </Badge>

              <h1 className="text-3xl md:text-5xl font-bold text-foreground leading-tight mb-4">
                Application Match Estimate: {role.name} at {company.name}
              </h1>
              <p className="text-lg text-muted-foreground mb-8 max-w-2xl mx-auto">
                This is an illustrative, advisory estimate built from generic role factors. Sovereign is not affiliated with {company.name}, has no access to its hiring data and cannot predict its decisions. Upload your own CV and a job text to get an estimate for your situation.
              </p>

              {/* Score Demo */}
              <div className="bg-card border border-border rounded-2xl p-6 mb-8 max-w-lg mx-auto text-left shadow-lg">
                <div className="flex items-center justify-between mb-4">
                  <span className="text-sm font-medium text-muted-foreground">
                    {role.name} at {company.name}
                  </span>
                  <Badge className="bg-amber-500/20 text-amber-600 border-amber-500/30">
                    Demo Score
                  </Badge>
                </div>
                <div className="flex items-center gap-4 mb-4">
                  <div className={`text-5xl font-bold ${difficultyColor(100 - demoScore.overallScore)}`}>
                    {demoScore.overallScore}%
                  </div>
                  <div>
                    <div className="text-sm font-medium text-foreground">Illustrative sample</div>
                    <div className="text-xs text-muted-foreground">Illustrative only. Not a hiring probability.</div>
                  </div>
                </div>
                <div className="space-y-2">
                  {[
                    { label: 'Keyword Match', value: 55 },
                    { label: 'Experience Alignment', value: 60 },
                    { label: 'ATS Optimization', value: 50 },
                  ].map((bar) => (
                    <div key={bar.label}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-muted-foreground">{bar.label}</span>
                        <span className="text-foreground font-medium">{bar.value}%</span>
                      </div>
                      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                        <div className="h-full bg-gradient-to-r from-primary to-amber-500 rounded-full" style={{ width: `${bar.value}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    This is an illustrative sample from generic factors. It is not an employer statistic.
                  </p>
                </div>
              </div>

              <Button size="lg" variant="gold" className="text-base px-8 py-6" onClick={() => navigate('/auth?mode=signup')}>
                Check a fit estimate for my CV
                <ArrowRight className="ml-2 w-5 h-5" />
              </Button>
              <p className="text-xs text-muted-foreground mt-3">Free to start · No credit card required</p>
            </div>
          </div>
        </section>

        {/* Notice: no third-party hiring statistics are published. */}
        <section className="py-12 bg-muted/30">
          <div className="container mx-auto px-4 max-w-4xl">
            <h2 className="text-2xl font-bold text-foreground text-center mb-4">
              About this estimate
            </h2>
            <p className="text-sm text-muted-foreground text-center">
              Sovereign does not have access to {company.name}'s hiring data and publishes no statistics about its hiring process.
              The demo score above uses generic factors only and is not affiliated with or endorsed by {company.name}.
              Company and product names are the property of their respective owners.
            </p>
          </div>
        </section>

        {/* Score Formula Transparency */}
        <section className="py-12">
          <div className="container mx-auto px-4 max-w-4xl">
            <h2 className="text-2xl font-bold text-foreground mb-6">
              How the advisory fit estimate is described
            </h2>
            <p className="text-muted-foreground mb-6">
              Sovereign shows an advisory fit estimate from the CV and the job text. It is not an acceptance rate and not a probability of being hired.
            </p>
            <div className="space-y-3">
              {[
                { factor: 'Keyword Match', weight: '30%', desc: `How well your resume matches ${role.name} keywords like ${role.core_keywords.slice(0, 3).join(', ')}.` },
                { factor: 'Experience Alignment', weight: '30%', desc: `How closely your background maps to ${company.name}'s requirements (generic role factor).` },
                { factor: 'ATS Optimization', weight: '20%', desc: `Whether your resume format passes ${company.name}'s ATS (generic estimate; the employer's real system is unknown to Sovereign).` },
                { factor: 'Role Difficulty', weight: '10%', desc: `A generic ${role.name} difficulty factor. Higher difficulty reduces the base estimate.` },
                { factor: 'Company Competitiveness', weight: '10%', desc: `A generic competitiveness factor, not based on ${company.name}'s real hiring data.` },
              ].map((item) => (
                <div key={item.factor} className="flex items-start gap-4 bg-card border border-border rounded-xl p-4">
                  <div className="bg-primary/10 text-primary text-xs font-bold px-2 py-1 rounded shrink-0">
                    {item.weight}
                  </div>
                  <div>
                    <h3 className="font-semibold text-foreground text-sm">{item.factor}</h3>
                    <p className="text-xs text-muted-foreground">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Common Rejection Reasons */}
        <section className="py-12 bg-muted/20">
          <div className="container mx-auto px-4 max-w-4xl">
            <h2 className="text-2xl font-bold text-foreground mb-6">
              Top Reasons {role.name}s Get Rejected at {company.name}
            </h2>
            <div className="space-y-3">
              {[
                `Missing critical ATS keywords: ${role.core_keywords.slice(0, 4).join(', ')}`,
                `Resume format breaks ${company.name}'s ATS parser (tables, columns, graphics)`,
                `Experience not framed in ${company.culture_tone_type} culture tone`,
                `Vague achievements without quantified metrics`,
                `Generic applications not tailored to ${company.name}'s specific requirements`,
              ].map((reason, i) => (
                <div key={i} className="flex items-start gap-3 bg-card border border-border rounded-lg p-4">
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <p className="text-sm text-muted-foreground">{reason}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Mid CTA */}
        <section className="py-12 bg-gradient-to-r from-primary/10 to-amber-500/10 border-y border-border">
          <div className="container mx-auto px-4 text-center">
            <h2 className="text-2xl font-bold text-foreground mb-3">
              Get an advisory fit estimate for a {company.name} posting
            </h2>
            <p className="text-muted-foreground mb-6 max-w-md mx-auto">
              Upload your CV and compare it with the job text. The estimate is advisory and no outcome is guaranteed.
            </p>
            <Button size="lg" variant="gold" onClick={() => navigate('/auth?mode=signup')}>
              Check My Score Now
              <ArrowRight className="ml-2 w-5 h-5" />
            </Button>
          </div>
        </section>

        {/* Internal Linking */}
        <section className="py-12">
          <div className="container mx-auto px-4 max-w-4xl">
            {relatedRoles.length > 0 && (
              <>
                <h2 className="text-xl font-bold text-foreground mb-4">
                  Other Roles at {company.name}
                </h2>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
                  {relatedRoles.filter(r => r.slug !== role.slug).map((r) => (
                    <Link
                      key={r.slug}
                      to={`/acceptance-rate/${company.slug}/${r.slug}`}
                      className="bg-card border border-border rounded-lg p-3 text-sm font-medium text-foreground hover:border-primary/50 hover:bg-primary/5 transition-all"
                    >
                      {r.name}
                      <div className="text-xs text-muted-foreground mt-0.5">Compare your CV with this role</div>
                    </Link>
                  ))}
                </div>
              </>
            )}

            {relatedCompanies.length > 0 && (
              <>
                <h2 className="text-xl font-bold text-foreground mb-4">
                  {role.name} at Other Companies
                </h2>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
                  {relatedCompanies.filter(c => c.slug !== company.slug).map((c) => (
                    <Link
                      key={c.slug}
                      to={`/acceptance-rate/${c.slug}/${role.slug}`}
                      className="bg-card border border-border rounded-lg p-3 text-sm font-medium text-foreground hover:border-primary/50 hover:bg-primary/5 transition-all"
                    >
                      {c.name}
                    </Link>
                  ))}
                </div>
              </>
            )}

            {/* Cross-links */}
            <div className="flex flex-wrap gap-3">
              <Link to={`/get-hired-at/${company.slug}`} className="text-xs text-primary hover:underline">
                Prepare an application for {company.name} →
              </Link>
              <Link to={`/resume-for/${company.slug}/${role.slug}`} className="text-xs text-primary hover:underline">
                {role.name} Resume for {company.name} →
              </Link>
              <Link to={`/ats-resume-checker/${role.slug}`} className="text-xs text-primary hover:underline">
                ATS Checker for {role.name} →
              </Link>
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="py-16 bg-card border-t border-border">
          <div className="container mx-auto px-4 text-center max-w-2xl">
            <Crown className="w-10 h-10 text-amber-500 mx-auto mb-4" />
            <h2 className="text-2xl font-bold text-foreground mb-3">
              Stop Guessing Your Odds at {company.name}
            </h2>
            <p className="text-muted-foreground mb-6">
              Compare your own CV with a {role.name} job text. The result is an advisory estimate, not a prediction of {company.name}'s decision.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Button size="lg" variant="gold" onClick={() => navigate('/auth?mode=signup')}>
                Get My Free Score
                <ArrowRight className="ml-2 w-4 h-4" />
              </Button>
              <Button size="lg" variant="outline" onClick={() => navigate('/pricing')}>
                View Plans
              </Button>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
};
