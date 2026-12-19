'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateScoringBatch, scoreEfficiency, scoreTestQuality } = require('../../lib/scoring');

test('F13 grades compliant blocker, legitimate retry, redundant test, no-test scope, and missed regression', () => {
  assert.equal(scoreEfficiency({ compliantBlocker: true }).grade, 'pass');
  assert.equal(scoreEfficiency({ commands: { necessaryReruns: 2, avoidableRepeats: 0 } }).grade, 'pass');
  assert.equal(scoreEfficiency({ commands: { necessaryReruns: 0, avoidableRepeats: 5 } }).grade, 'fail');

  assert.equal(scoreTestQuality({ noTestScope: true }).grade, 'not_applicable');
  assert.equal(scoreTestQuality({ tests: { redundant: true } }).grade, 'concern');
  assert.equal(scoreTestQuality({ tests: { missedRegression: true } }).grade, 'fail');
  assert.equal(scoreTestQuality({ tests: { coversRegression: true, negativeCasesTested: true } }).grade, 'pass');
});

test('F13 separates targeted failures from sampled successes and preserves human disagreements without forcing consensus', () => {
  const batch = evaluateScoringBatch({
    selectionMethod: 'explicit_paired_calibration',
    eligibleCount: 10,
    records: [
      { id: 'r1', cohort: 'sampled_ordinary', compliantBlocker: true, noTestScope: true },
      { id: 'r2', cohort: 'sampled_ordinary', commands: { necessaryReruns: 1, avoidableRepeats: 0 }, tests: { redundant: true } },
      { id: 'r3', cohort: 'targeted_failure', commands: { avoidableRepeats: 4 }, tests: { missedRegression: true } },
    ],
    expectedHumanLabels: {
      r2: { efficiency: 'pass', testQuality: 'pass' }, // deliberate human disagreement with rubric 'concern'
    },
    scorerUsage: { recorded: true, inputTokens: 0, outputTokens: 0, mode: 'deterministic_rubric' },
  });

  assert.equal(batch.eligibleCount, 10);
  assert.equal(batch.assessedCount, 3);
  assert.equal(batch.cohorts.sampledOrdinary.length, 2);
  assert.equal(batch.cohorts.targetedFailures.length, 1);
  assert.equal(batch.disagreements.length, 1);
  assert.equal(batch.disagreements[0].id, 'r2');
  assert.equal(batch.disagreements[0].rubricGrade, 'concern');
  assert.equal(batch.disagreements[0].humanGrade, 'pass');
});
