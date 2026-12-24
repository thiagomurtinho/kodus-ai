/**
 * The frozen Code Review corpus: loading it and checking what makes it usable
 * as a benchmark (provenance, adjudication, class separation, hashes).
 * Each check returns the list of problems; an empty list means it holds.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CLASSES = [
    'historical_contaminated',
    'calibration',
    'holdout',
    'extras',
    'clean_controls',
];
const DISPOSITIONS = ['true', 'refuted', 'unresolved'];
const PENDING = 'pending independent review';
// Keys that would put an answer key inside the reviewed repository.
const GOLD_KEYS = /^(gold|golden.*|answer_key|expected_findings|defects)$/i;
const SHA = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

const read = (dir, name) =>
    JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));

function loadCorpus(dir = __dirname) {
    return {
        corpus: read(dir, 'corpus.json'),
        labels: read(dir, 'labels.json'),
        manifest: read(dir, 'manifest.json'),
    };
}

const isMissing = (v) =>
    !!v &&
    typeof v === 'object' &&
    typeof v.missing === 'string' &&
    !!v.missing;

/** Every historical comment names its source and reviewed SHA, or says why not. */
function provenanceProblems(comments) {
    const problems = [];
    const ids = new Set();
    for (const c of comments) {
        if (ids.has(c.id)) problems.push(`${c.id}: duplicated id`);
        ids.add(c.id);
        const s = c.source || {};
        if (!s.repo || !s.pr || !s.comment_id || !s.url) {
            problems.push(`${c.id}: incomplete source`);
        }
        if (!SHA256.test(s.body_sha256 || '')) {
            problems.push(`${c.id}: no body hash`);
        }
        for (const key of ['reviewed_sha', 'base_sha', 'head_sha']) {
            if (!SHA.test(c[key]) && !isMissing(c[key])) {
                problems.push(
                    `${c.id}: ${key} neither a SHA nor marked missing`,
                );
            }
        }
        for (const key of [
            'contract_version',
            'rules_version',
            'review_profile',
            'ci_at_reviewed_sha',
        ]) {
            if (c[key] === undefined || c[key] === null || c[key] === '') {
                problems.push(`${c.id}: ${key} silently absent`);
            }
        }
    }
    return problems;
}

/**
 * Two labels per finding. The disposition only leaves `unresolved` when both
 * labels are present, come from different adjudicators and agree.
 */
function reconcile(finding) {
    const [first, second] = finding.labels;
    if (!second || second.status === PENDING) return 'unresolved';
    if (first.adjudicator === second.adjudicator) return 'unresolved';
    return first.disposition === second.disposition
        ? first.disposition
        : 'unresolved';
}

function labelProblems(findings, comments) {
    const known = new Set(comments.map((c) => c.id));
    const labelled = new Set();
    const problems = [];
    for (const f of findings) {
        const at = f.comment;
        if (!known.has(at)) problems.push(`${at}: unknown comment`);
        if (labelled.has(at)) problems.push(`${at}: labelled twice`);
        labelled.add(at);
        if (!f.root_cause_id) problems.push(`${at}: no root cause id`);
        if (!f.severity) problems.push(`${at}: no severity`);
        if (!Array.isArray(f.labels) || f.labels.length !== 2) {
            problems.push(`${at}: needs two label slots`);
            continue;
        }
        for (const l of f.labels) {
            if (l.status === PENDING) continue;
            if (!l.adjudicator) problems.push(`${at}: anonymous label`);
            if (!DISPOSITIONS.includes(l.disposition)) {
                problems.push(`${at}: bad disposition ${l.disposition}`);
            } else if (l.disposition !== 'unresolved' && !l.evidence?.length) {
                // An author agreeing or disagreeing is not evidence.
                problems.push(`${at}: ${l.disposition} without evidence`);
            }
        }
        if (f.disposition !== reconcile(f)) {
            problems.push(`${at}: disposition does not follow from its labels`);
        }
    }
    for (const id of known) {
        if (!labelled.has(id)) problems.push(`${id}: not labelled`);
    }
    return problems;
}

function goldKeys(value, at = '$') {
    if (!value || typeof value !== 'object') return [];
    return Object.entries(value).flatMap(([k, v]) => [
        ...(GOLD_KEYS.test(k) ? [`${at}.${k}: answer key in the corpus`] : []),
        ...goldKeys(v, `${at}.${k}`),
    ]);
}

/** Every case with its class and the hashes that identify its code. */
function classedCases(corpus) {
    const historical = corpus.historical_comments.map((c) => ({
        id: c.id,
        class: CLASSES[0],
        keys: [c.reviewed_sha, c.head_sha],
    }));
    const rest = CLASSES.slice(1).flatMap((cls) =>
        (corpus[cls] || []).map((c) => ({
            id: c.id,
            class: cls,
            keys: [c.head_sha, c.input_sha256],
        })),
    );
    return [...historical, ...rest].map((c) => ({
        ...c,
        keys: c.keys.filter((k) => typeof k === 'string'),
    }));
}

/** No case or code is in the holdout and also anywhere a reviewer saw it. */
function leakageProblems(corpus) {
    const problems = goldKeys(corpus);
    const cases = classedCases(corpus);
    const ids = new Set();
    for (const c of cases) {
        if (ids.has(c.id)) problems.push(`${c.id}: listed twice`);
        ids.add(c.id);
    }
    const seen = new Map();
    for (const c of cases.filter((x) => x.class !== 'holdout')) {
        for (const k of c.keys) seen.set(k, c.id);
    }
    for (const c of cases.filter((x) => x.class === 'holdout')) {
        if (!c.keys.length) problems.push(`${c.id}: holdout case without hash`);
        for (const k of c.keys) {
            if (seen.has(k)) {
                problems.push(`${c.id}: same code as ${seen.get(k)}`);
            }
        }
    }
    for (const c of corpus.holdout || []) {
        if (!SHA256.test(c.answer_key_sha256 || '')) {
            problems.push(`${c.id}: answer key not committed to by hash`);
        }
    }
    return problems;
}

function denominators(corpus, findings) {
    const cases = classedCases(corpus);
    return {
        ...Object.fromEntries(
            CLASSES.map((cls) => [
                cls,
                cases.filter((c) => c.class === cls).length,
            ]),
        ),
        historical_pull_requests: new Set(
            corpus.historical_comments.map(
                (c) => `${c.source.repo}#${c.source.pr}`,
            ),
        ).size,
        calibration_seeded_defects: corpus.calibration.reduce(
            (n, c) => n + c.seeded_defect_count,
            0,
        ),
        dispositions: Object.fromEntries(
            DISPOSITIONS.map((d) => [
                d,
                findings.filter((f) => f.disposition === d).length,
            ]),
        ),
    };
}

const FROZEN = ['corpus.json', 'labels.json'];
const hashFile = (dir, name) => sha256(fs.readFileSync(path.join(dir, name)));

function manifestProblems({ corpus, labels, manifest }, dir = __dirname) {
    const problems = [];
    for (const name of FROZEN) {
        if (manifest.files?.[name] !== hashFile(dir, name)) {
            problems.push(`${name}: hash differs from the manifest`);
        }
    }
    const expected = denominators(corpus, labels.findings);
    if (JSON.stringify(manifest.denominators) !== JSON.stringify(expected)) {
        problems.push('denominators differ from the corpus');
    }
    if (!SHA.test(manifest.harness_reference?.sha || '')) {
        problems.push('harness reference SHA not pinned');
    }
    return problems;
}

/** Rewrites the manifest's hashes and denominators after an intended change. */
function freeze(dir = __dirname) {
    const { corpus, labels, manifest } = loadCorpus(dir);
    manifest.files = Object.fromEntries(
        FROZEN.map((name) => [name, hashFile(dir, name)]),
    );
    manifest.denominators = denominators(corpus, labels.findings);
    fs.writeFileSync(
        path.join(dir, 'manifest.json'),
        `${JSON.stringify(manifest, null, 4)}\n`,
    );
}

function allProblems(dir = __dirname) {
    const data = loadCorpus(dir);
    const { historical_comments: comments } = data.corpus;
    return [
        ...provenanceProblems(comments),
        ...labelProblems(data.labels.findings, comments),
        ...leakageProblems(data.corpus),
        ...manifestProblems(data, dir),
    ];
}

module.exports = {
    CLASSES,
    PENDING,
    sha256,
    loadCorpus,
    provenanceProblems,
    reconcile,
    labelProblems,
    leakageProblems,
    denominators,
    manifestProblems,
    allProblems,
    freeze,
};

if (require.main === module) {
    if (process.argv.includes('--freeze')) freeze();
    const problems = allProblems();
    for (const p of problems) console.error(p);
    console.log(
        problems.length ? `${problems.length} problem(s)` : 'corpus ok',
    );
    process.exit(problems.length ? 1 : 0);
}
