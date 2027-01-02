/**
 * Server-side entry used only by scripts/prerenderPublicPages.mjs (never shipped to the browser).
 * It renders the REAL Terms, Privacy, Refund and Contact page components (with a plain header/footer)
 * and the static home / pricing / features summaries to HTML strings.
 */
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import Terms from '@/pages/Terms';
import Privacy from '@/pages/Privacy';
import Refund from '@/pages/Refund';
import Contact from '@/pages/Contact';
import { StaticHome, StaticPricing, StaticFeatures, StaticMatchChecker, StaticCvJobMatch, StaticAcquisitionPage, PRODUCT_DESCRIPTION } from './StaticPages';
import { ACQUISITION_PAGES } from '@/lib/acquisitionContent';
import ToolsDirectory from '@/pages/ToolsDirectory';
import EnterpriseLanding from '@/pages/EnterpriseLanding';

export interface PrerenderedPage {
  path: string;
  title: string;
  description: string;
  html: string;
}

const render = (path: string, node: React.ReactNode) =>
  renderToString(<StaticRouter location={path}>{node}</StaticRouter>);

export function prerenderAll(): PrerenderedPage[] {
  const productSummary = PRODUCT_DESCRIPTION.split('. ').slice(0, 1).join('. ') + '.';
  return [
    { path: '/', title: 'Sovereign: AI CV builder, job analysis and application assistant', description: productSummary, html: render('/', <StaticHome />) },
    { path: '/pricing', title: 'Pricing | Sovereign', description: 'Sovereign plans and prices in USD: Standard, Pro, Elite, Enterprise / Agency and the one-time Single Pass. Subscriptions renew automatically until cancelled.', html: render('/pricing', <StaticPricing />) },
    { path: '/features', title: 'Features | Sovereign', description: productSummary, html: render('/features', <StaticFeatures />) },
    { path: '/terms', title: 'Terms of Service | Sovereign', description: 'Terms of Service for Sovereign: seller identity, Merchant of Record, subscriptions, credits, acceptable use and liability.', html: render('/terms', <Terms />) },
    { path: '/privacy', title: 'Privacy Policy | Sovereign', description: 'How Sovereign processes personal data: categories, AI processing, processors, retention, your rights and contact.', html: render('/privacy', <Privacy />) },
    { path: '/refund', title: 'Refund Policy | Sovereign', description: 'Sovereign refund and cancellation policy: statutory withdrawal rights, Paddle refund review, Single Pass, and how to request a refund.', html: render('/refund', <Refund />) },
    { path: '/contact', title: 'Contact | Sovereign', description: 'Contact the seller of Sovereign: support, legal and privacy requests, seller identity.', html: render('/contact', <Contact />) },
    { path: '/fit-score', title: 'Document match checker | Sovereign', description: 'Free advisory comparison of your own proposal or resume with a job brief. Not a hiring probability and not a ranking of people.', html: render('/fit-score', <StaticMatchChecker />) },
    { path: '/cv-job-match', title: 'Free CV to job match checker | Sovereign', description: 'Compare your own CV with a job description. Requirements are marked Supported, Partially supported, Not found, or Unclear. The fit score is an advisory estimate, not a hiring probability.', html: render('/cv-job-match', <StaticCvJobMatch />) },
    { path: '/tools', title: 'Free career document tools | Sovereign', description: 'Working Sovereign tools for comparing your own application documents with a job brief, trying the product demo, and building a CV.', html: render('/tools', <ToolsDirectory />) },
    { path: '/enterprise', title: 'Agency document analysis | Sovereign', description: 'Sovereign Agency reads application documents and prepares evidence reports. People remain responsible for hiring decisions.', html: render('/enterprise', <EnterpriseLanding />) },
    ...ACQUISITION_PAGES.map((page) => ({
      path: page.path,
      title: page.title,
      description: page.description,
      html: render(page.path, <StaticAcquisitionPage page={page} />),
    })),
  ];
}
