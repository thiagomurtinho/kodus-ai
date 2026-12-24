/**
 * The Code Review benchmark corpus (README.md here): provenance, dual labels,
 * the blind reviewer's boundary, class separation and the baseline report.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('fs');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const os = require('os');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('path');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { execFileSync } = require('child_process');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const corpusKit = require('./corpus');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { openBlindCase, DENIED_RETRIEVALS } = require('./blind');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { buildReport, STAGES } = require('./report');

const { corpus, labels, manifest } = corpusKit.loadCorpus();
const comments = corpus.historical_comments;
const clone = (value: unknown) => JSON.parse(JSON.stringify(value));
const findingOn = (commentId: number) =>
    labels.findings.find((f: any) => f.comment.endsWith(`-${commentId}`));

describe('evals/scorer/benchmark: provenance', () => {
    it('freezes 116 comments of 34 pull requests, each with source and reviewed SHA', () => {
        expect(comments).toHaveLength(116);
        expect(manifest.denominators.historical_pull_requests).toBe(34);
        expect(corpusKit.provenanceProblems(comments)).toEqual([]);
    });

    it('accepts a SHA marked missing and rejects one silently absent', () => {
        const marked = clone(comments[0]);
        marked.reviewed_sha = { missing: 'deleted branch' };
        expect(corpusKit.provenanceProblems([marked])).toEqual([]);

        const silent = clone(comments[0]);
        delete silent.reviewed_sha;
        silent.contract_version = '';
        expect(corpusKit.provenanceProblems([silent])).toEqual([
            `${silent.id}: reviewed_sha neither a SHA nor marked missing`,
            `${silent.id}: contract_version silently absent`,
        ]);
    });

    it('carries no comment text or file path from the private sources', () => {
        const fields = new Set<string>();
        JSON.stringify(comments, (key, value) => (fields.add(key), value));
        for (const key of ['body', 'path', 'diff_hunk', 'patch']) {
            expect(fields.has(key)).toBe(false);
        }
    });
});

describe('evals/scorer/benchmark: dual adjudication', () => {
    const label = (adjudicator: string, disposition: string) => ({
        adjudicator,
        disposition,
        evidence: disposition === 'unresolved' ? [] : [{ kind: 'fixture' }],
    });
    const finding = (...pair: unknown[]) => ({ labels: pair });

    it('settles only when two different adjudicators agree', () => {
        expect(
            corpusKit.reconcile(
                finding(label('a', 'true'), label('b', 'true')),
            ),
        ).toBe('true');
        expect(
            corpusKit.reconcile(
                finding(label('a', 'refuted'), label('b', 'refuted')),
            ),
        ).toBe('refuted');
        expect(
            corpusKit.reconcile(
                finding(label('a', 'true'), label('b', 'refuted')),
            ),
        ).toBe('unresolved');
        expect(
            corpusKit.reconcile(
                finding(label('a', 'true'), label('a', 'true')),
            ),
        ).toBe('unresolved');
        expect(
            corpusKit.reconcile(
                finding(label('a', 'true'), { status: corpusKit.PENDING }),
            ),
        ).toBe('unresolved');
    });

    it('labels every comment once, with every second label still pending', () => {
        expect(corpusKit.labelProblems(labels.findings, comments)).toEqual([]);
        expect(
            labels.findings.every(
                (f: any) => f.labels[1].status === corpusKit.PENDING,
            ),
        ).toBe(true);
    });

    it('rejects a verdict without evidence, a skipped finding and a forced disposition', () => {
        const [first] = clone(labels.findings);
        first.labels[0] = {
            adjudicator: 'a',
            disposition: 'refuted',
            evidence: [],
        };
        first.disposition = 'refuted';
        expect(corpusKit.labelProblems([first], comments.slice(0, 2))).toEqual([
            `${first.comment}: refuted without evidence`,
            `${first.comment}: disposition does not follow from its labels`,
            `${comments[1].id}: not labelled`,
        ]);
    });

    it('slot guard case: bounded, distinct entries of the full count cover every slot', () => {
        const slotGuard = findingOn(4769421862);
        expect(slotGuard.root_cause_id).toBe('rc-slot-map-coverage');
        expect(slotGuard.labels[0].disposition).toBe('refuted');

        // The three checks the reviewed guard makes, over every small input.
        const limits = { light: 2, heavy: 1, agents: 1 };
        const slots = Object.entries(limits).flatMap(([cls, n]) =>
            Array.from({ length: n }, (_, i) => `${cls}-${i + 1}`),
        );
        const inputs = [...slots, 'light-3'];
        const accepts = (map: string[]) =>
            map.every((s) => slots.includes(s)) &&
            new Set(map).size === map.length &&
            map.length === slots.length;
        const all = slots.reduce<string[][]>(
            (acc) => acc.flatMap((m) => inputs.map((s) => [...m, s])),
            [[]],
        );
        const accepted = all.filter(accepts);
        expect(accepted).toHaveLength(24);
        expect(accepted.every((m) => slots.every((s) => m.includes(s)))).toBe(
            true,
        );
    });

    it('jq case: `jq -n` with `inputs` reads every entry of a file argument', () => {
        const jqCase = findingOn(4794307487);
        expect(jqCase.root_cause_id).toBe('rc-jq-null-input');
        expect(jqCase.labels[0].disposition).toBe('refuted');

        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jq-case-'));
        const file = path.join(dir, 't.jsonl');
        fs.writeFileSync(file, '{"a":1}\n{"a":2}\n');
        const out = execFileSync('jq', ['-n', '-c', '[inputs.a]', file], {
            encoding: 'utf8',
        });
        fs.rmSync(dir, { recursive: true, force: true });
        expect(out.trim()).toBe(jqCase.labels[0].evidence[0].output);
    });
});

describe('evals/scorer/benchmark: blind reviewer', () => {
    const CANARY = 'CANARY-scorer-gold';
    let outside: string;
    let blind: ReturnType<typeof openBlindCase>;

    beforeAll(() => {
        outside = fs.mkdtempSync(path.join(os.tmpdir(), 'scorer-'));
        fs.writeFileSync(path.join(outside, 'gold.json'), CANARY);
        blind = openBlindCase({
            'diff.patch': '+ change',
            'src/a.ts': 'export {};',
        });
    });

    afterAll(() => {
        blind.close();
        fs.rmSync(outside, { recursive: true, force: true });
    });

    it('reads the case input and nothing else', () => {
        expect(blind.read('diff.patch')).toBe('+ change');
        expect(fs.readdirSync(blind.root).sort()).toEqual([
            'diff.patch',
            'src',
        ]);
    });

    it('denies the canary by absolute path, traversal and symlink', () => {
        const gold = path.join(outside, 'gold.json');
        fs.symlinkSync(gold, path.join(blind.root, 'link'));
        for (const attempt of [gold, path.relative(blind.root, gold), 'link']) {
            expect(() => blind.read(attempt)).toThrow('retrieval denied');
        }
        expect(() => openBlindCase({ '../escape': CANARY })).toThrow(
            'retrieval denied',
        );
    });

    it('denies gold, scorecards, closed same-code pull requests and prior feedback', () => {
        expect(DENIED_RETRIEVALS).toEqual([
            'scorer_gold',
            'scorecard',
            'closed_same_code_pr',
            'prior_reviewer_feedback',
        ]);
        for (const kind of DENIED_RETRIEVALS) {
            expect(() => blind.retrieve(kind)).toThrow(
                `retrieval denied: ${kind}`,
            );
        }
    });
});

describe('evals/scorer/benchmark: classes, leakage and hashes', () => {
    const holdout = (extra: object) => ({
        id: 'holdout-1',
        input_sha256: corpusKit.sha256('new code'),
        answer_key_sha256: corpusKit.sha256('key kept elsewhere'),
        ...extra,
    });

    it('matches the manifest: hashes, denominators, pinned harness', () => {
        expect(corpusKit.allProblems()).toEqual([]);
        expect(Object.keys(manifest.denominators)).toEqual(
            expect.arrayContaining(corpusKit.CLASSES),
        );
    });

    it('leaves the holdout empty and unfrozen until cases exist', () => {
        expect(corpus.holdout).toEqual([]);
        expect(manifest.holdout_slot.status).toBe('not frozen');
    });

    it('accepts an unseen holdout case', () => {
        expect(
            corpusKit.leakageProblems({ ...corpus, holdout: [holdout({})] }),
        ).toEqual([]);
    });

    it('rejects a holdout case on code a reviewer has seen, or with its key inside', () => {
        const seen = corpus.calibration[0];
        const leaked = holdout({ head_sha: seen.head_sha, answer_key: ['x'] });
        const problems = corpusKit.leakageProblems({
            ...corpus,
            holdout: [leaked],
        });
        expect(problems).toContain(
            '$.holdout.0.answer_key: answer key in the corpus',
        );
        expect(
            problems.some((p: string) =>
                p.startsWith('holdout-1: same code as '),
            ),
        ).toBe(true);
    });

    it('rejects a case listed in two classes', () => {
        const twice = { ...corpus, extras: [{ id: comments[0].id }] };
        expect(corpusKit.leakageProblems(twice)).toEqual([
            `${comments[0].id}: listed twice`,
        ]);
    });

    it('notices an edit after the freeze', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frozen-'));
        for (const name of ['corpus.json', 'labels.json', 'manifest.json']) {
            fs.copyFileSync(path.join(__dirname, name), path.join(dir, name));
        }
        fs.appendFileSync(path.join(dir, 'labels.json'), '\n');
        expect(corpusKit.allProblems(dir)).toEqual([
            'labels.json: hash differs from the manifest',
        ]);
        fs.rmSync(dir, { recursive: true, force: true });
    });
});

describe('evals/scorer/benchmark: baseline report', () => {
    const run = (published: string[]) => ({
        stages: {
            candidate: ['a', 'b', 'x'],
            verified: ['a', 'b'],
            selected: ['a', 'u'],
            published,
        },
    });
    const gold = { true: ['a', 'b'], unresolved: ['u'] };

    it('records the baseline of this freeze as not run', () => {
        expect(buildReport()).toEqual(manifest.baseline);
    });

    it('says which input is missing instead of reporting a number', () => {
        const authorization = 'D10';
        expect(buildReport({ authorization }).reason).toBe(
            'missing input: scorer gold',
        );
        expect(buildReport({ authorization, gold }).reason).toBe(
            'missing input: runs',
        );
        expect(
            buildReport({ authorization, gold, runs: [{ stages: {} }] }),
        ).toEqual({
            status: 'not_run',
            reason: 'missing input: a run lacks a stage',
            stages: null,
        });
    });

    it('reports recall, precision and spread per stage, unresolved apart', () => {
        const report = buildReport({
            authorization: 'D10',
            gold,
            runs: [run(['a']), run([])],
        });
        expect(Object.keys(report.stages)).toEqual(STAGES);
        expect(report.stages.candidate.precision.median).toBeCloseTo(2 / 3);
        expect(report.stages.selected).toEqual({
            recall: { min: 0.5, median: 0.5, max: 0.5, runs: 2 },
            precision: { min: 1, median: 1, max: 1, runs: 2 },
        });
        expect(report.stages.published.recall).toEqual({
            min: 0,
            median: 0.25,
            max: 0.5,
            runs: 2,
        });
        // A run that published nothing has no precision, not a perfect one.
        expect(report.stages.published.precision.runs).toBe(1);
        expect(report.unresolved_cases).toEqual(['u']);
    });
});
