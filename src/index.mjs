import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const config = {
  languages: ['JavaScript', 'TypeScript'], minStars: 1000, minForks: 100,
  minDownloads: 10000, limit: 10, onlyUnassigned: true, onlyConfirmed: false,
  reposPerLanguage: 50, activeDays: 90,
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
let lastSearch = 0;
const token = process.env.GITHUB_TOKEN;
const warnings = [];
async function request(url, github = false, optional = false) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000), headers: github ? {
      Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`,
      'User-Agent': 'fc-bug-finder',
    } : {} });
    if (optional && res.status === 404) return null;
    if (res.ok) return res.json();
    if (attempt < 3 && (res.status === 429 || res.status >= 500 ||
      (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after'))))) {
      const retry = Number(res.headers.get('retry-after') || 0) * 1000;
      const reset = res.headers.get('x-ratelimit-remaining') === '0' ? Number(res.headers.get('x-ratelimit-reset') || 0)*1000-Date.now()+1000 : 0;
      await sleep(Math.max(retry, reset, 2000 * 2**attempt)); continue;
    }
    throw new Error(`${res.status} ${url}: ${(await res.text()).slice(0, 250)}`);
  }
}
async function gh(path, params = {}, optional = false) {
  if (path.startsWith('/search/')) {
    await sleep(Math.max(0, 2200 - (Date.now()-lastSearch))); lastSearch = Date.now();
  }
  const url = new URL('https://api.github.com' + path);
  for (const [k,v] of Object.entries(params)) url.searchParams.set(k,v);
  const data = await request(url, true, optional);
  if (data?.incomplete_results) warnings.push(`Incomplete GitHub results: ${url}`);
  return data;
}
export function repoMatches(repository, fullName) {
  const raw = typeof repository === 'string' ? repository : repository?.url;
  if (!raw) return false;
  const match = raw.match(/(?:^github:|^(?:git\+)?(?:https?|ssh|git):\/\/(?:git@)?github\.com\/|^git@github\.com:)([^/\s]+)\/([^/#?\s]+)/i);
  return !!match && `${match[1]}/${match[2].replace(/\.git$/i,'')}`.toLowerCase() === fullName.toLowerCase();
}
export function isBug(issue, cfg = config) {
  const labels = (issue.labels ?? []).map(l => typeof l === 'string' ? l : l.name);
  return issue.state === 'open' && !issue.pull_request &&
    (!cfg.onlyUnassigned || !(issue.assignees?.length || issue.assignee)) &&
    labels.some(l => /\bbug\b/i.test(l)) &&
    !labels.some(l => /\b(duplicate|invalid|wontfix|not planned)\b/i.test(l)) &&
    (!cfg.onlyConfirmed || labels.some(l => /\bconfirmed\b/i.test(l) && !/\bunconfirmed\b|not confirmed/i.test(l)));
}
async function packageNames(repo) {
  const names = new Set([repo.name]);
  const root = await gh(`/repos/${repo.full_name}/contents/package.json`, {}, true);
  if (root?.content) {
    try { const p = JSON.parse(Buffer.from(root.content,'base64').toString()); if (p.name && !p.private) names.add(p.name); } catch {}
  }
  // Discover common monorepo layouts (packages/*).
  const dir = await gh(`/repos/${repo.full_name}/contents/packages`, {}, true);
  if (Array.isArray(dir)) for (const entry of dir.filter(x=>x.type==='dir').slice(0,30)) {
    names.add(entry.name); names.add(`@${repo.owner.login.toLowerCase()}/${entry.name}`);
    const file = await gh(`/repos/${repo.full_name}/contents/${entry.path}/package.json`, {}, true);
    if (file?.content) try { const p=JSON.parse(Buffer.from(file.content,'base64').toString()); if(p.name&&!p.private) names.add(p.name); } catch {}
  }
  return names;
}
async function qualifyingPackage(repo) {
  let best = null;
  for (const name of await packageNames(repo)) {
    const encoded = encodeURIComponent(name);
    const meta = await request(`https://registry.npmjs.org/${encoded}/latest`, false, true);
    if (!meta || !repoMatches(meta.repository,repo.full_name)) continue;
    const data = await request(`https://api.npmjs.org/downloads/point/last-week/${encoded}`, false, true);
    if (data?.downloads >= config.minDownloads && (!best || data.downloads > best.downloads)) best = {name, downloads:data.downloads, start:data.start, end:data.end};
  }
  return best;
}
async function bugs(repo, pkg) {
  // REST listing avoids one search per label and supports custom bug labels.
  const results = [];
  for (let page=1; ;page++) {
    const items = await gh(`/repos/${repo.full_name}/issues`, {state:'open',sort:'created',direction:'desc',per_page:100,page,...(config.onlyUnassigned?{assignee:'none'}:{})});
    for (const issue of items.filter(i=>isBug(i))) results.push({
      repository:repo.full_name, language:repo.language, stars:repo.stargazers_count, forks:repo.forks_count,
      license:repo.license.spdx_id, npmPackage:pkg.name, weeklyDownloads:pkg.downloads, downloadPeriod:{start:pkg.start,end:pkg.end},
      number:issue.number,title:issue.title,url:issue.html_url,createdAt:issue.created_at,comments:issue.comments,
      labels:issue.labels.map(l=>l.name),description:issue.body,
    });
    if (results.length >= config.limit || items.length < 100) break;
  }
  return results.slice(0,config.limit);
}
async function main() {
  if (!token) throw new Error('Set the GITHUB_TOKEN environment variable.');
  const repos = new Map();
  const since = new Date(Date.now()-config.activeDays*86400000).toISOString().slice(0,10);
  for (const language of config.languages) {
    const data = await gh('/search/repositories',{q:`language:${language} stars:>=${config.minStars} forks:>=${config.minForks} pushed:>=${since} archived:false fork:false is:public`,sort:'stars',order:'desc',per_page:config.reposPerLanguage});
    for (const repo of data.items) if(repo.has_issues && repo.license?.spdx_id && !['NOASSERTION','NONE'].includes(repo.license.spdx_id)) repos.set(repo.id,repo);
  }
  const found=[]; let qualified=0;
  for (const repo of repos.values()) {
    console.log(`Scanning ${repo.full_name}...`);
    try { const pkg=await qualifyingPackage(repo); if(!pkg) continue; qualified++; found.push(...await bugs(repo,pkg)); }
    catch(error) { warnings.push(`${repo.full_name}: ${error.message}`); console.warn(warnings.at(-1)); }
  }
  const issues=found.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,config.limit);
  console.table(issues.map(({repository,title,weeklyDownloads,stars,forks,createdAt})=>({repository,title,weeklyDownloads,stars,forks,createdAt})));
  for (const i of issues) console.log(`${i.repository} #${i.number}: ${i.url}`);
  await writeFile('bugs-report.json',JSON.stringify({generatedAt:new Date().toISOString(),config,scanned:repos.size,qualified,warnings,issues},null,2));
  console.log(`Saved bugs-report.json (${issues.length} issues, ${warnings.length} warnings).`);
  if(warnings.length) process.exitCode=2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e=>{console.error(e);process.exitCode=1;});
