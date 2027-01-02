import { Link } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';

const TOOLS = [
  {
    href: '/proposal-checker',
    title: 'Proposal checker',
    does: 'Reviews a proposal draft you paste. It flags a weak opening, generic wording, missing points from an optional job brief, unclear value, and unsupported claims. It does not invent qualifications.',
    needs: 'Your proposal draft. A job description is optional. No account is required. The review runs in the browser.',
    next: 'Edit the draft yourself, then use the document match checker if you want an overlap estimate.',
  },
  {
    href: '/fiverr-gig-optimizer',
    title: 'Fiverr gig optimizer',
    does: 'Reviews a gig title and description you enter for clarity, specificity, readability, and whether your own keywords appear. It does not predict ranking or sales. Sovereign is not affiliated with Fiverr.',
    needs: 'Your gig title, description, category, and target audience. Keywords are optional. No account is required.',
    next: 'Read the gig description guide if you want the checklist before you edit.',
  },
  {
    href: '/freelance-jobs',
    title: 'Freelance workflow',
    does: 'Explains what to do with a brief you already found. This public page does not list live marketplace jobs.',
    needs: 'A brief you are allowed to use.',
    next: 'Open the proposal checker or the application guide.',
  },
  {
    href: '/cv-job-match',
    title: 'CV to job match checker',
    does: 'Compares your own CV with a job description and marks each stated requirement Supported, Partially supported, Not found, or Unclear. Excerpts are copied from the CV. The fit score is an advisory estimate, not a hiring probability.',
    needs: 'Your CV text, or a PDF, DOCX, or TXT file, plus a job description of at least 40 characters or a public job URL. No account is required.',
    next: 'Create an account if you want to keep the CV and prepare a draft you review yourself.',
  },
  {
    href: '/fit-score',
    title: 'Document match checker',
    does: 'Compares a job brief with your own proposal, cover letter or resume text and shows an advisory overlap estimate.',
    needs: 'At least 40 characters of the brief and 40 characters of your draft. No account is required.',
    next: 'Open Sovereign if you want a revised draft.',
  },
  {
    href: '/demo',
    title: 'Live product demo',
    does: 'Walks through how Sovereign reads a sample brief and draft. The sample is demonstration text, not a customer document.',
    needs: 'Nothing. You can run the demo without an account.',
    next: 'Create an account when you want to use your own documents.',
  },
  {
    href: '/cv-builder',
    title: 'CV builder',
    does: 'Lets you build a CV and export it. Guest use is limited; signing in keeps your work.',
    needs: 'Your own CV details. Do not paste someone else’s private documents.',
    next: 'Compare the finished CV with a job brief in the match checker.',
  },
  {
    href: '/proposals-for',
    title: 'Proposal guides',
    does: 'Role-specific pages that explain what a proposal draft usually needs to address. They are guides, not automated hiring scores.',
    needs: 'Choose the guide closest to the work you are applying for.',
    next: 'Paste the real brief into the match checker.',
  },
];

export default function ToolsDirectory() {
  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead
        title="Free career document tools | Sovereign"
        description="Working Sovereign tools for comparing your own application documents with a job brief, trying the product demo, and building a CV."
        canonical="https://sovereignapp.pro/tools"
        schema={{
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: 'Sovereign free career document tools',
          url: 'https://sovereignapp.pro/tools',
        }}
      />
      <Header />
      <main className="container mx-auto max-w-4xl px-4 pb-20 pt-40">
        <h1 className="text-4xl font-black">Free document tools</h1>
        <p className="mt-3 max-w-2xl text-zinc-400">
          These tools work on text you provide. They explain document overlap. They do not predict hiring decisions.
        </p>
        <div className="mt-8 grid gap-4">
          {TOOLS.map((tool) => (
            <article key={tool.href} className="rounded-2xl border border-zinc-800 bg-zinc-950 p-5">
              <h2 className="text-xl font-semibold">
                <Link className="text-amber-300 hover:underline" to={tool.href}>{tool.title}</Link>
              </h2>
              <p className="mt-2 text-sm text-zinc-300">{tool.does}</p>
              <p className="mt-2 text-sm text-zinc-400">What you provide: {tool.needs}</p>
              <p className="mt-2 text-sm text-zinc-500">Next step: {tool.next}</p>
            </article>
          ))}
        </div>
        <p className="mt-8 text-sm text-zinc-400">
          The document match checker stays at <Link className="text-amber-400 underline" to="/fit-score">/fit-score</Link>.
          Upwork-specific review is on the <Link className="text-amber-400 underline" to="/upwork-proposal-checker">Upwork proposal checker</Link>.
          Enterprise document review is described on the <Link className="text-amber-400 underline" to="/enterprise">Agency page</Link>.
        </p>
      </main>
      <Footer />
    </div>
  );
}
