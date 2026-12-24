/**
 * Rebuilds the historical comments of corpus.json from GitHub. The source
 * repositories are private and this one is public, so only pointers, SHAs and
 * content hashes are written: never a comment body, a file path or code.
 *
 * Needs `gh` with read access to the sources:
 *   node evals/scorer/benchmark/harvest.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sha256 } = require('./corpus');

const WINDOW = { from: '2026-11-25T00:00:00Z', until: '2026-12-04T21:51:21Z' };
const SOURCES = ['vat-of-acid/shape-up-os', 'vat-of-acid/gatedeck'];
const BOT = 'kodus-selfhosted-thiago[bot]';

/** jq must end in `| tojson`: one JSON value per line, across pages. */
function api(endpoint, jq) {
    const out = execFileSync(
        'gh',
        ['api', '--paginate', endpoint, '--jq', jq],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    return out
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
}

const missing = (reason) => ({ missing: reason });

function ciAt(repo, sha) {
    const conclusions = api(
        `repos/${repo}/commits/${sha}/check-runs?per_page=100`,
        '.check_runs[] | (.conclusion // "pending") | tojson',
    );
    if (conclusions.length === 0) return missing('no check run on this SHA');
    const count = {};
    for (const c of conclusions.sort()) count[c] = (count[c] || 0) + 1;
    return count;
}

/** The badges the bot puts on each comment: category and severity. */
function badges(body) {
    const [, category, severity] = [
        ...body.slice(0, 600).matchAll(/!\[([^\]]+)\]/g),
    ].map((m) => m[1]);
    return { category, severity };
}

function harvestRepo(repo) {
    const all = api(
        `repos/${repo}/pulls/comments?per_page=100&since=${WINDOW.from}`,
        '.[] | {id, pr: (.pull_request_url | split("/") | last | tonumber), user: .user.login, reply_to: .in_reply_to_id, original_commit_id, created_at, body} | tojson',
    );
    const found = all.filter(
        (c) =>
            c.user === BOT &&
            c.created_at >= WINDOW.from &&
            c.created_at < WINDOW.until,
    );
    const pulls = new Map();
    const ci = new Map();
    return found.map((c) => {
        if (!pulls.has(c.pr)) {
            const [pr] = api(
                `repos/${repo}/pulls/${c.pr}`,
                '{base: .base.sha, head: .head.sha, merge: .merge_commit_sha, merged} | tojson',
            );
            pulls.set(c.pr, pr);
        }
        const sha = c.original_commit_id;
        if (sha && !ci.has(sha)) ci.set(sha, ciAt(repo, sha));
        const pr = pulls.get(c.pr);
        const { category, severity } = badges(c.body);
        return {
            id: `${repo.split('/')[1]}-${c.id}`,
            source: {
                repo,
                pr: c.pr,
                comment_id: c.id,
                url: `https://github.com/${repo}/pull/${c.pr}#discussion_r${c.id}`,
                created_at: c.created_at,
                body_sha256: sha256(c.body),
            },
            reviewed_sha:
                sha || missing('GitHub returned no original_commit_id'),
            base_sha: pr.base,
            head_sha: pr.head,
            merge_sha: pr.merged
                ? pr.merge
                : missing('pull request not merged'),
            ci_at_reviewed_sha: sha ? ci.get(sha) : missing('no reviewed SHA'),
            bot_category: category || missing('no category badge'),
            bot_severity: severity || missing('no severity badge'),
            contract_version: missing('not recorded with the review'),
            rules_version: missing('not recorded with the review'),
            review_profile: missing('not recorded with the review'),
            replies: all
                .filter((r) => r.reply_to === c.id)
                .map((r) => ({
                    comment_id: r.id,
                    author: r.user,
                    body_sha256: sha256(r.body),
                })),
        };
    });
}

function main() {
    const comments = SOURCES.flatMap(harvestRepo).sort(
        (a, b) => a.source.comment_id - b.source.comment_id,
    );
    const file = path.join(__dirname, 'corpus.json');
    const corpus = JSON.parse(fs.readFileSync(file, 'utf8'));
    corpus.window = WINDOW;
    corpus.historical_comments = comments;
    fs.writeFileSync(file, `${JSON.stringify(corpus, null, 4)}\n`);
    const pulls = new Set(
        comments.map((c) => `${c.source.repo}#${c.source.pr}`),
    );
    console.log(`${comments.length} comments on ${pulls.size} pull requests`);
}

if (require.main === module) main();
