import { Link, useLocation } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { GigOptimizerTool } from '@/components/tools/GigOptimizerTool';
import { ProposalReviewTool } from '@/components/tools/ProposalReviewTool';
import { acquisitionPage } from '@/lib/acquisitionContent';
import { trackEvent } from '@/lib/analytics';
import { APP_DOMAIN } from '@/lib/plans';
import NotFound from '@/pages/NotFound';

export default function AcquisitionPage() {
  const { pathname } = useLocation();
  const page = acquisitionPage(pathname);
  if (!page) return <NotFound />;

  const trackSignup = (to: string, label: string) => {
    if (to.startsWith('/auth')) {
      trackEvent('signup_cta_clicked', { page_path: page.path, cta: label.slice(0, 40) });
    }
  };

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead
        title={page.title}
        description={page.description}
        canonical={`${APP_DOMAIN}${page.path}`}
        schema={{
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: page.h1,
          description: page.description,
          url: `${APP_DOMAIN}${page.path}`,
        }}
      />
      <Header />
      <main className="container mx-auto max-w-3xl px-4 pb-20 pt-28 sm:pt-40">
        <nav aria-label="Breadcrumb" className="text-sm text-zinc-500">
          <Link to="/tools" className="text-amber-300 underline">Tools</Link>
          <span aria-hidden="true"> / </span>
          <span>{page.h1}</span>
        </nav>
        <h1 className="mt-4 text-3xl font-black sm:text-4xl">{page.h1}</h1>
        {page.disclaimer ? <p className="mt-3 text-sm text-zinc-400">{page.disclaimer}</p> : null}
        {page.intro.map((paragraph) => (
          <p key={paragraph} className="mt-3 text-zinc-300">{paragraph}</p>
        ))}
        {page.tool === 'proposal' || page.tool === 'upwork-proposal' ? (
          <ProposalReviewTool
            toolId={page.tool === 'upwork-proposal' ? 'upwork_proposal_checker' : 'proposal_checker'}
            jobRequiredHint={page.tool === 'upwork-proposal' ? 'Paste the Upwork job post you are allowed to use.' : 'Paste the brief if you have it.'}
          />
        ) : null}
        {page.tool === 'gig' ? <GigOptimizerTool /> : null}
        {page.sections.map((section) => (
          <section key={section.heading} className="mt-8">
            <h2 className="text-2xl font-semibold">{section.heading}</h2>
            {section.body.map((paragraph) => (
              <p key={paragraph} className="mt-3 text-zinc-300">{paragraph}</p>
            ))}
          </section>
        ))}
        <section className="mt-8 rounded-2xl border border-zinc-800 p-4">
          <h2 className="text-xl font-semibold">{page.exampleTitle}</h2>
          {page.example.map((paragraph) => (
            <p key={paragraph} className="mt-2 text-sm text-zinc-300">{paragraph}</p>
          ))}
        </section>
        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Limitations</h2>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-zinc-300">
            {page.limitations.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>
        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Questions</h2>
          <dl className="mt-3 space-y-4">
            {page.faqs.map((faq) => (
              <div key={faq.question}>
                <dt className="font-semibold">{faq.question}</dt>
                <dd className="mt-1 text-sm text-zinc-300">{faq.answer}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Related pages</h2>
          <ul className="mt-3 flex flex-col gap-2">
            {page.links.map((link) => (
              <li key={link.to}><Link className="text-amber-300 underline" to={link.to}>{link.label}</Link></li>
            ))}
          </ul>
        </section>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          {page.primaryCta.to.startsWith('#') ? (
            <a href={page.primaryCta.to} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-amber-400 px-4 text-sm font-semibold text-black">
              {page.primaryCta.label}
            </a>
          ) : (
            <Link
              to={page.primaryCta.to}
              onClick={() => trackSignup(page.primaryCta.to, page.primaryCta.label)}
              className="inline-flex min-h-11 items-center justify-center rounded-lg bg-amber-400 px-4 text-sm font-semibold text-black"
            >
              {page.primaryCta.label}
            </Link>
          )}
          {page.secondaryCta ? (
            <Link
              to={page.secondaryCta.to}
              onClick={() => trackSignup(page.secondaryCta.to, page.secondaryCta.label)}
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-zinc-700 px-4 text-sm font-semibold"
            >
              {page.secondaryCta.label}
            </Link>
          ) : null}
        </div>
        <p className="mt-6 text-sm text-zinc-500">
          Privacy: paste only text you are allowed to use. Read the <Link className="text-amber-300 underline" to="/privacy">Privacy Policy</Link>.
          Free checkers do not create an account record of the draft.
        </p>
      </main>
      <Footer />
    </div>
  );
}
