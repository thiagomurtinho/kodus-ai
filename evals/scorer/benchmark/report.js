/**
 * The baseline report: recall and precision per review stage, their spread over
 * repeats, and what is still unresolved. Without authorization or inputs it
 * says `not_run` and why; it never fills a metric it did not measure.
 */
const STAGES = ['candidate', 'verified', 'selected', 'published'];

const notRun = (reason) => ({ status: 'not_run', reason, stages: null });

const ratio = (a, b) => (b ? a / b : null);

function spread(values) {
    const known = values.filter((v) => v !== null).sort((a, b) => a - b);
    if (!known.length) return null;
    const mid = Math.floor(known.length / 2);
    return {
        min: known[0],
        median:
            known.length % 2 ? known[mid] : (known[mid - 1] + known[mid]) / 2,
        max: known[known.length - 1],
        runs: known.length,
    };
}

/**
 * runs: [{ stages: { <stage>: [findingId] } }]
 * gold: { true: [findingId], unresolved: [findingId] }, kept by the scorer.
 * A finding in neither is a false positive; an unresolved one counts neither way.
 */
function buildReport({ authorization, runs, gold } = {}) {
    if (!authorization) return notRun('D10 not authorized');
    if (!gold?.true?.length) return notRun('missing input: scorer gold');
    if (!runs?.length) return notRun('missing input: runs');
    const incomplete = runs.some((r) =>
        STAGES.some((s) => !Array.isArray(r.stages?.[s])),
    );
    if (incomplete) return notRun('missing input: a run lacks a stage');

    const unresolved = new Set(gold.unresolved || []);
    const truth = new Set(gold.true);
    const stages = {};
    for (const stage of STAGES) {
        const scored = runs.map((r) => {
            const found = [...new Set(r.stages[stage])].filter(
                (id) => !unresolved.has(id),
            );
            const hits = found.filter((id) => truth.has(id)).length;
            return {
                recall: ratio(hits, truth.size),
                precision: ratio(hits, found.length),
            };
        });
        stages[stage] = {
            recall: spread(scored.map((s) => s.recall)),
            precision: spread(scored.map((s) => s.precision)),
        };
    }
    return {
        status: 'measured',
        authorization,
        stages,
        unresolved_cases: [...unresolved].sort(),
    };
}

module.exports = { buildReport, STAGES };
