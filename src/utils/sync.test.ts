import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClockSample,
  selectBestClockOffset,
  projectPlaybackTime,
  computeDriftAction,
  formatTimecode,
  parseChatTimecodes,
} from './sync';

test('NTP clock offset calculation selects lowest-RTT sample', () => {
  const s1 = computeClockSample(1000, 1520, 1040); // rtt 40, server ahead by 500
  assert.equal(s1.rttMs, 40);
  assert.equal(s1.offsetMs, 500);

  const s2 = computeClockSample(2000, 2600, 2200); // rtt 200, noisier
  const best = selectBestClockOffset([s2, s1]);
  assert.equal(best.rttMs, 40);
  assert.equal(best.offsetMs, 500);
});

test('projectPlaybackTime advances only when playing and clamps to duration', () => {
  assert.equal(projectPlaybackTime(120, 10000, false, 1, 15000, 300), 120);
  assert.equal(projectPlaybackTime(120, 10000, true, 1, 15000, 300), 125);
  assert.equal(projectPlaybackTime(120, 10000, true, 2, 15000, 300), 130);
  assert.equal(projectPlaybackTime(298, 10000, true, 1, 15000, 300), 300);
});

test('computeDriftAction chooses none, rate_nudge, or hard_seek cleanly', () => {
  assert.equal(computeDriftAction(10.0, 10.04, true, 1).kind, 'none');

  const behind = computeDriftAction(10.0, 10.35, true, 1);
  assert.equal(behind.kind, 'rate_nudge');
  if (behind.kind === 'rate_nudge') {
    assert.ok(behind.adjustedRate > 1);
    assert.ok(behind.adjustedRate <= 1.05);
  }

  const ahead = computeDriftAction(10.35, 10.0, true, 1);
  assert.equal(ahead.kind, 'rate_nudge');
  if (ahead.kind === 'rate_nudge') {
    assert.ok(ahead.adjustedRate < 1);
    assert.ok(ahead.adjustedRate >= 0.95);
  }

  const far = computeDriftAction(10.0, 12.5, true, 1);
  assert.equal(far.kind, 'hard_seek');

  const pausedFar = computeDriftAction(10.0, 10.4, false, 1);
  assert.equal(pausedFar.kind, 'hard_seek');
});

test('formatTimecode formats minutes and hours with leading zeros', () => {
  assert.equal(formatTimecode(0), '00:00');
  assert.equal(formatTimecode(65), '01:05');
  assert.equal(formatTimecode(3723), '1:02:03');
  assert.equal(formatTimecode(NaN), '00:00');
});

test('parseChatTimecodes extracts clickable movie timestamps', () => {
  const parts = parseChatTimecodes('Look at 12:34 and also 1:02:10 wow');
  assert.deepEqual(parts, [
    { type: 'text', value: 'Look at ' },
    { type: 'timecode', value: '12:34', seconds: 12 * 60 + 34 },
    { type: 'text', value: ' and also ' },
    { type: 'timecode', value: '1:02:10', seconds: 3600 + 2 * 60 + 10 },
    { type: 'text', value: ' wow' },
  ]);
});
