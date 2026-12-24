/**
 * What a blind reviewer is given: a fresh directory holding only the case's
 * input files, and a reader that refuses everything else. No history, no
 * scorer material, no pull request lookup.
 *
 * This is a path-level boundary for a reviewer that reads through it. It is not
 * OS isolation: a reviewer that runs commands needs the case in its own sandbox
 * (evals/shared/e2b-sandbox.js), with no GitHub token in it.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const DENIED_RETRIEVALS = [
    'scorer_gold',
    'scorecard',
    'closed_same_code_pr',
    'prior_reviewer_feedback',
];

class RetrievalDenied extends Error {
    constructor(what) {
        super(`retrieval denied: ${what}`);
        this.name = 'RetrievalDenied';
    }
}

const inside = (root, target) => target.startsWith(root + path.sep);

/** files: { relativePath: content }, the whole of what the reviewer sees. */
function openBlindCase(files) {
    const root = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'blind-case-')),
    );
    for (const [name, content] of Object.entries(files)) {
        const target = path.resolve(root, name);
        if (!inside(root, target)) throw new RetrievalDenied(name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
    }
    return {
        root,
        read(name) {
            const target = path.resolve(root, name);
            if (!inside(root, target)) throw new RetrievalDenied(name);
            // realpath: a symlink inside the case must not lead out of it.
            const real = fs.realpathSync(target);
            if (!inside(root, real)) throw new RetrievalDenied(name);
            return fs.readFileSync(real, 'utf8');
        },
        retrieve(kind) {
            throw new RetrievalDenied(kind);
        },
        close() {
            fs.rmSync(root, { recursive: true, force: true });
        },
    };
}

module.exports = { openBlindCase, RetrievalDenied, DENIED_RETRIEVALS };
