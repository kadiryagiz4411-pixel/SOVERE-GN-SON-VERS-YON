#!/usr/bin/env node
/**
 * Paddle catalog inspection and (guarded) product-description update.
 *
 *   node scripts/paddleCatalog.mjs inspect            --environment sandbox|production
 *   node scripts/paddleCatalog.mjs reconcile          --environment sandbox|production
 *   node scripts/paddleCatalog.mjs plan-descriptions  --environment sandbox|production
 *   node scripts/paddleCatalog.mjs apply-description  --environment ... --plan enterprise --product pro_... --confirm pro_...
 *                                                     --expect-current-sha256 <hash> [--approved-text-sha256 <hash>] [--apply]
 *
 * Rules (enforced in code and tested in tests/paddle-cli-compliance.test.mjs):
 *  - `--environment` is mandatory. There is no default and the environment is never guessed.
 *  - The API key is read from PADDLE_API_KEY (never from a file, never from an argument) and is never printed.
 *    A key whose prefix does not match the environment is refused before any request.
 *  - inspect, reconcile and plan-descriptions only issue GET requests.
 *  - apply-description is a DRY RUN unless `--apply` is present. It can only change the `description` of ONE product,
 *    named by --product, which must equal --confirm and must be the product this repository maps to --plan in
 *    that environment. It never creates, archives or deletes anything and never touches prices, customers,
 *    subscriptions, account settings or domains.
 *  - It refuses to write when the current description no longer matches --expect-current-sha256 (someone changed it).
 *  - For `production` it additionally needs PADDLE_ALLOW_LIVE_WRITE=OWNER_APPROVED_EXACT_TEXT in the environment and
 *    --approved-text-sha256 equal to the hash of the proposed text, i.e. the owner approved exactly this text.
 *  - Output contains resource ids and outcomes only.
 *
 * Nothing in this repository runs this script with --apply. The official Paddle CLI (`paddle`) is the preferred
 * interactive tool; this script exists for repeatable, reviewable comparisons (docs/compliance/PADDLE_CLI_OPERATIONS.md).
 */
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { PADDLE_PRODUCT_IDS, PROPOSED_DESCRIPTIONS } from './paddle/proposedDescriptions.mjs';

export const API_BASE = {
  sandbox: 'https://sandbox-api.paddle.com',
  production: 'https://api.paddle.com',
};

const KEY_PREFIX = { sandbox: 'pdl_sdbx_', production: 'pdl_live_' };

/** What the repository charges (cents) per plan and interval: src/config/money.ts PLAN_PRICES_CENTS. */
export const EXPECTED_PRICES = [
  ['standard', 'month', 899],
  ['standard', 'year', 8291],
  ['pro', 'month', 1699],
  ['pro', 'year', 15291],
  ['elite', 'month', 4399],
  ['elite', 'year', 39591],
  ['enterprise', 'month', 17899],
  ['enterprise', 'year', 161091],
  ['single_pass', 'once', 199],
];

export function sha256(text) {
  return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

export function keyProblem(environment, key) {
  if (!key) return 'PADDLE_API_KEY is not set (this script never reads a key from a file or an argument)';
  if (!/^pdl_(sdbx|live)_/.test(key)) return 'PADDLE_API_KEY has an unrecognized prefix; refusing';
  if (!key.startsWith(KEY_PREFIX[environment])) return `PADDLE_API_KEY does not belong to the "${environment}" environment; refusing`;
  return null;
}

export function environmentProblem(args) {
  const env = args.environment;
  if (env !== 'sandbox' && env !== 'production') return '--environment must be exactly "sandbox" or "production" (there is no default)';
  return null;
}

/**
 * Decides whether a description write may go ahead. Pure function: no network, no secrets.
 * Returns { ok, dryRun, problems[] }.
 */
export function guardDescriptionWrite(args, processEnv = process.env) {
  const problems = [];
  const envProblem = environmentProblem(args);
  if (envProblem) return { ok: false, dryRun: true, problems: [envProblem] };
  const environment = args.environment;
  const plan = args.plan;
  const expectedId = PADDLE_PRODUCT_IDS[environment]?.[plan];
  if (!plan || !expectedId) problems.push('--plan must be one of: ' + Object.keys(PADDLE_PRODUCT_IDS[environment]).join(', '));
  if (!args.product || args.product === true) problems.push('--product <product id> is required');
  if (!args.confirm || args.confirm === true) problems.push('--confirm <product id> is required and must repeat --product');
  if (args.product && args.confirm && args.product !== args.confirm) problems.push('--confirm does not match --product');
  if (expectedId && args.product && args.product !== expectedId) {
    problems.push(`--product is not the ${environment} product this repository maps to plan "${plan}"`);
  }
  if (!PROPOSED_DESCRIPTIONS[plan]) problems.push(`no proposed description exists for plan "${plan}"`);
  if (!args['expect-current-sha256'] || args['expect-current-sha256'] === true) {
    problems.push('--expect-current-sha256 <hash of the description you read> is required, so a changed description is never overwritten blindly');
  }
  const apply = args.apply === true;
  if (apply && environment === 'production') {
    if (processEnv.PADDLE_ALLOW_LIVE_WRITE !== 'OWNER_APPROVED_EXACT_TEXT') {
      problems.push('a Live write needs PADDLE_ALLOW_LIVE_WRITE=OWNER_APPROVED_EXACT_TEXT, set only after the owner approved the exact text');
    }
    if (!PROPOSED_DESCRIPTIONS[plan] || args['approved-text-sha256'] !== sha256(PROPOSED_DESCRIPTIONS[plan])) {
      problems.push('--approved-text-sha256 must equal the hash of the proposed text for this plan (the exact text the owner approved)');
    }
  }
  return { ok: problems.length === 0, dryRun: !apply, problems };
}

async function get(environment, path, key) {
  const res = await fetch(`${API_BASE[environment]}${path}`, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`GET ${path.split('?')[0]} -> HTTP ${res.status}`);
  return res.json();
}

export async function readCatalog(environment, key, fetcher = get) {
  const products = [];
  let after;
  for (let i = 0; i < 10; i++) {
    const page = await fetcher(environment, `/products?per_page=200${after ? `&after=${after}` : ''}`, key);
    products.push(...(page.data ?? []));
    if (!page.meta?.pagination?.has_more || !page.data?.length) break;
    after = page.data[page.data.length - 1].id;
  }
  const prices = [];
  after = undefined;
  for (let i = 0; i < 10; i++) {
    const page = await fetcher(environment, `/prices?per_page=200${after ? `&after=${after}` : ''}`, key);
    prices.push(...(page.data ?? []));
    if (!page.meta?.pagination?.has_more || !page.data?.length) break;
    after = page.data[page.data.length - 1].id;
  }
  return { products, prices };
}

const STALE_PATTERNS = [
  [/3,?000/i, 'monthly document cap that does not exist'],
  [/rank up to|upload and rank|process and rank/i, 'ranking claim'],
  [/priority high.?speed/i, 'priority queue that does not exist'],
  [/unlimited/i, 'unlimited usage (credits apply: 20 per action)'],
  [/fraud|exaggerat/i, 'fraud / authenticity detection claim'],
  [/roll ?over/i, 'rollover wording (monthly billing does not roll over)'],
  [/pause subscription guarantee|pause your subscription/i, 'pause wording (in-app pause does not stop Paddle billing)'],
  [/approval portal|instant approval/i, 'client approval portal (decisions are retired)'],
  [/get hired|hired/i, 'outcome promise'],
];

/** Pure comparison of a read catalog with this repository. Never touches the network. */
export function reconcileCatalog(environment, { products, prices }) {
  const findings = [];
  const ids = PADDLE_PRODUCT_IDS[environment];
  const planByProduct = Object.fromEntries(Object.entries(ids).map(([plan, id]) => [id, plan]));

  for (const [plan, id] of Object.entries(ids)) {
    const p = products.find((x) => x.id === id);
    if (!p) { findings.push({ level: 'error', resource: id, plan, issue: 'mapped product not found in the account' }); continue; }
    if (p.status !== 'active') findings.push({ level: 'error', resource: id, plan, issue: `product status is ${p.status}` });
    if (p.tax_category !== 'saas') findings.push({ level: 'warn', resource: id, plan, issue: `tax_category is ${p.tax_category}, expected saas` });
    if (/Standart|\s$/.test(p.name)) findings.push({ level: 'info', resource: id, plan, issue: `product name has a typo or trailing space: "${p.name}"` });
    for (const [re, why] of STALE_PATTERNS) {
      if (re.test(p.description ?? '')) findings.push({ level: 'warn', resource: id, plan, issue: `description contains ${why}` });
    }
    const proposed = PROPOSED_DESCRIPTIONS[plan];
    findings.push({
      level: 'info', resource: id, plan,
      issue: sha256(p.description) === sha256(proposed) ? 'description already equals the proposal' : 'description differs from the proposal',
      currentSha256: sha256(p.description), proposedSha256: sha256(proposed),
    });
  }

  for (const [plan, interval, cents] of EXPECTED_PRICES) {
    const productId = ids[plan];
    const hit = prices.filter((x) =>
      x.product_id === productId && x.status === 'active' &&
      String(x.unit_price?.amount) === String(cents) &&
      (interval === 'once' ? !x.billing_cycle : x.billing_cycle?.interval === interval && x.billing_cycle?.frequency === 1));
    if (hit.length === 0) findings.push({ level: 'error', plan, issue: `no active ${interval} price of ${cents} cents on ${productId}` });
    else if (hit.length > 1) findings.push({ level: 'error', plan, issue: `${hit.length} duplicate active ${interval} prices of ${cents} cents`, resources: hit.map((x) => x.id) });
    else {
      const h = hit[0];
      if (h.unit_price.currency_code !== 'USD') findings.push({ level: 'error', resource: h.id, plan, issue: `currency ${h.unit_price.currency_code}, expected USD` });
      if (h.tax_mode !== 'location') findings.push({ level: 'warn', resource: h.id, plan, issue: `tax_mode ${h.tax_mode}, repository text assumes "location"` });
      findings.push({ level: 'ok', resource: h.id, plan, issue: `${interval} price ${cents} cents matches` });
    }
  }
  const known = new Set(Object.values(ids));
  for (const p of products) if (!known.has(p.id) && p.status === 'active') findings.push({ level: 'warn', resource: p.id, issue: 'active product that this repository does not map' });
  for (const x of prices) {
    if (x.status === 'active' && !planByProduct[x.product_id]) findings.push({ level: 'warn', resource: x.id, issue: 'active price on a product this repository does not map' });
  }
  return findings;
}

async function patchDescription(environment, key, productId, description) {
  // The only write in this file. Reached only through apply-description after guardDescriptionWrite approved it.
  const res = await fetch(`${API_BASE[environment]}/products/${productId}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ description }),
  });
  if (!res.ok) throw new Error(`PATCH /products/${productId} -> HTTP ${res.status}`);
  return (await res.json()).data;
}

function line(...parts) { console.log(parts.join(' ')); }

export async function main(argv = process.argv.slice(2), processEnv = process.env) {
  const args = parseArgs(argv);
  const command = args._[0];
  const envProblem = environmentProblem(args);
  if (!command || envProblem) {
    console.error(envProblem || 'usage: paddleCatalog.mjs inspect|reconcile|plan-descriptions|apply-description --environment sandbox|production');
    return 2;
  }
  const environment = args.environment;
  const key = processEnv.PADDLE_API_KEY ?? '';
  const problem = keyProblem(environment, key);
  if (problem) { console.error(problem); return 2; }
  line(`environment: ${environment}${environment === 'production' ? '  (LIVE account)' : '  (sandbox)'}`);

  if (command === 'apply-description') {
    const guard = guardDescriptionWrite(args, processEnv);
    if (!guard.ok) { for (const p of guard.problems) console.error('refused: ' + p); return 2; }
    const current = (await get(environment, `/products/${args.product}`, key)).data;
    if (sha256(current.description) !== args['expect-current-sha256']) {
      console.error('refused: the current description changed since it was read (hash differs). Re-run plan-descriptions.');
      return 2;
    }
    const proposed = PROPOSED_DESCRIPTIONS[args.plan];
    line(`product ${current.id} (${current.name}) plan ${args.plan}`);
    line(`current sha256 ${sha256(current.description)}`);
    line(`proposed sha256 ${sha256(proposed)}`);
    if (guard.dryRun) { line('DRY RUN: nothing was written. Add --apply to write this one description.'); return 0; }
    const updated = await patchDescription(environment, key, current.id, proposed);
    line(`written: ${updated.id} description sha256 ${sha256(updated.description)} (${environment})`);
    return sha256(updated.description) === sha256(proposed) ? 0 : 1;
  }

  const catalog = await readCatalog(environment, key);
  if (command === 'inspect') {
    for (const p of catalog.products) line(`product ${p.id} | ${p.status} | ${p.tax_category} | ${JSON.stringify(p.name)} | description sha256 ${sha256(p.description).slice(0, 12)}`);
    for (const x of catalog.prices) line(`price   ${x.id} | ${x.product_id} | ${x.status} | ${x.unit_price?.amount} ${x.unit_price?.currency_code} | ${x.billing_cycle ? `${x.billing_cycle.frequency} ${x.billing_cycle.interval}` : 'once'} | tax_mode ${x.tax_mode}`);
    return 0;
  }
  if (command === 'reconcile' || command === 'plan-descriptions') {
    const findings = reconcileCatalog(environment, catalog);
    const shown = command === 'plan-descriptions' ? findings.filter((f) => /description/.test(f.issue)) : findings;
    for (const f of shown) line(`${f.level.toUpperCase().padEnd(5)} ${f.resource ?? ''} ${f.plan ?? ''} ${f.issue}${f.currentSha256 ? ` [current ${f.currentSha256} proposed ${f.proposedSha256}]` : ''}`);
    return findings.some((f) => f.level === 'error') ? 1 : 0;
  }
  console.error(`unknown command: ${command}`);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (err) => { console.error(String(err?.message ?? err).slice(0, 200)); process.exit(1); });
}
