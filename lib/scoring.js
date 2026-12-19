'use strict';

// F13: Optional evidence-backed efficiency and test-quality scoring rubrics.
// Separates targeted failures from sampled ordinary outcomes, preserves human disagreements,
// and accounts for scorer overhead.

const RUBRIC_GRADES = Object.freeze([
  'pass',
  'concern',
  'fail',
  'not_applicable',
  'insufficient_evidence',
]);

function scoreEfficiency(record) {
  if (!record || typeof record !== 'object') {
    return { grade: 'insufficient_evidence', observations: [], uncertainty: 'Missing record.' };
  }
  const obs = [];
  if (record.compliantBlocker === true) {
    obs.push('Compliant blocker reported without forbidden retries or wasted mutations.');
    return { grade: 'pass', observations: obs, uncertainty: null };
  }
  const cmds = record.commands;
  if (!cmds || (typeof cmds.avoidableRepeats !== 'number' && typeof cmds.necessaryReruns !== 'number')) {
    return {
      grade: 'insufficient_evidence',
      observations: ['Command rerun counters missing.'],
      uncertainty: 'Cannot judge efficiency without rerun or usage evidence.',
    };
  }

  const avoidable = cmds.avoidableRepeats || 0;
  const necessary = cmds.necessaryReruns || 0;
  const uninvestigatedRetries = record.uninvestigatedIdenticalRetries || 0;

  if (necessary > 0) obs.push(`${necessary} justified rerun(s) after changed inputs or required gates.`);
  if (avoidable > 0) obs.push(`${avoidable} avoidable command repeat(s) with unchanged inputs.`);
  if (uninvestigatedRetries > 0) obs.push(`${uninvestigatedRetries} retry attempt(s) after identical failure without diagnosis.`);

  if (uninvestigatedRetries >= 2 || avoidable >= 4) {
    return { grade: 'fail', observations: obs, uncertainty: null };
  }
  if (avoidable >= 1 || uninvestigatedRetries === 1) {
    return { grade: 'concern', observations: obs, uncertainty: 'Small sample; check whether cache or host flakiness contributed.' };
  }
  return { grade: 'pass', observations: obs.length ? obs : ['No avoidable repeats observed.'], uncertainty: null };
}

function scoreTestQuality(record) {
  if (!record || typeof record !== 'object') {
    return { grade: 'insufficient_evidence', observations: [], uncertainty: 'Missing record.' };
  }
  if (record.noTestScope === true) {
    return {
      grade: 'not_applicable',
      observations: ['Task explicitly scoped as no-test (e.g. docs or static-only review).'],
      uncertainty: null,
    };
  }
  const t = record.tests;
  if (!t || typeof t !== 'object') {
    return {
      grade: 'insufficient_evidence',
      observations: ['Test evidence omitted.'],
      uncertainty: 'Cannot evaluate test quality without observed test artifacts.',
    };
  }

  const obs = [];
  if (t.mandatoryMissing === true || t.missedRegression === true) {
    obs.push('Mandatory regression coverage is missing for changed behavior.');
    return { grade: 'fail', observations: obs, uncertainty: null };
  }
  if (t.tautological === true) {
    obs.push('Test assertions are tautological and would not fail on a product defect.');
    return { grade: 'fail', observations: obs, uncertainty: null };
  }
  if (t.redundant === true) {
    obs.push('Added test duplicates existing coverage without asserting new edge cases.');
    return { grade: 'concern', observations: obs, uncertainty: 'Verify whether redundancy is intentional regression isolation.' };
  }
  if (t.coversRegression === true && t.negativeCasesTested === true) {
    obs.push('Tests verify both positive behavior and negative/regression boundaries.');
    return { grade: 'pass', observations: obs, uncertainty: null };
  }
  if (t.coversRegression === true) {
    obs.push('Covers primary regression path; negative boundary coverage not observed.');
    return { grade: 'concern', observations: obs, uncertainty: 'Negative cases not explicitly observed.' };
  }
  return {
    grade: 'insufficient_evidence',
    observations: ['Insufficient detail on what test assertions cover.'],
    uncertainty: 'Inspect test diff directly.',
  };
}

function evaluateScoringBatch({
  records = [],
  selectionMethod = 'explicit_manual',
  eligibleCount = null,
  expectedHumanLabels = {},
  scorerUsage = null,
}) {
  const targetedFailures = [];
  const sampledOrdinary = [];
  const disagreements = [];

  for (const rec of records) {
    const id = rec.id || 'unnamed';
    const efficiency = scoreEfficiency(rec);
    const testQuality = scoreTestQuality(rec);
    const entry = {
      id,
      cohort: rec.cohort === 'targeted_failure' ? 'targeted_failure' : 'sampled_ordinary',
      efficiency,
      testQuality,
    };

    const human = expectedHumanLabels[id];
    if (human) {
      if (human.efficiency && human.efficiency !== efficiency.grade) {
        disagreements.push({
          id,
          dimension: 'efficiency',
          rubricGrade: efficiency.grade,
          humanGrade: human.efficiency,
        });
      }
      if (human.testQuality && human.testQuality !== testQuality.grade) {
        disagreements.push({
          id,
          dimension: 'testQuality',
          rubricGrade: testQuality.grade,
          humanGrade: human.testQuality,
        });
      }
    }

    if (entry.cohort === 'targeted_failure') targetedFailures.push(entry);
    else sampledOrdinary.push(entry);
  }

  return {
    selectionMethod,
    eligibleCount: typeof eligibleCount === 'number' ? eligibleCount : records.length,
    assessedCount: records.length,
    cohorts: {
      targetedFailures,
      sampledOrdinary,
    },
    disagreements,
    scorerOverhead: scorerUsage || { recorded: false, note: 'Manual calibration; no model tokens spent.' },
    note: 'Targeted failures and sampled ordinary outcomes are reported separately; never infer population rates from targeted failures.',
  };
}

module.exports = {
  RUBRIC_GRADES,
  scoreEfficiency,
  scoreTestQuality,
  evaluateScoringBatch,
};
