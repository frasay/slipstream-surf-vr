import assert from 'node:assert/strict';
import { GameSettings } from '../src/gameSettings.js';
import { WaveField } from '../src/waveField.js';
import { SupBoard } from '../src/supBoard.js';

function testSandbarReformPeelAndBathymetry() {
  const settings = new GameSettings();
  assert.equal(settings.breakDirection, 1.0, 'Expected Right-Hander default (breakDirection = 1.0)');
  const wf = new WaveField(settings);
  assert.equal(wf.zFadeOut, 236.0, 'Expected two-stage 236m sandbar reform run (zFadeOut = 236.0)');

  const pts0 = wf.getActivePeelPoints(14.0);
  const pts1 = wf.getActivePeelPoints(16.0);
  assert.ok(pts0.length > 0 && pts1.length > 0, 'Expected active sandbar peel points');

  const dx = pts1[0].x - pts0[0].x;
  const dz = pts1[0].z - pts0[0].z;
  assert.ok(dz > 9.5, `Expected crisp sandbar swell advance (got dz=${dz.toFixed(2)})`);
  assert.ok(dx < -10.0, `Expected Right-Hander peel moving toward -X (got dx=${dx.toFixed(2)})`);

  // Verify two-stage bathymetry: shallow outer bar (< 2.0m) -> deeper mid-bay gutter (> 2.4m) -> shallow inner reform (< 1.8m)
  const outerBarDepth = wf.sampleReefDepth(18.0, 22.0);
  const gutterDepth = wf.sampleReefDepth(18.0, 92.0 + wf.reefOriginZ);
  const innerBarDepth = wf.sampleReefDepth(18.0, 155.0 + wf.reefOriginZ);
  assert.ok(outerBarDepth < 2.0, `Expected shallow outer sandbar < 2.0m (got ${outerBarDepth.toFixed(2)}m)`);
  assert.ok(gutterDepth > 2.4, `Expected deeper mid-bay gutter > 2.4m (got ${gutterDepth.toFixed(2)}m)`);
  assert.ok(innerBarDepth < 1.8, `Expected shallow inner reform bank < 1.8m (got ${innerBarDepth.toFixed(2)}m)`);
  console.log(`PASS 1: Sandbar reform peel & 2-stage floor (outer=${outerBarDepth.toFixed(2)}m -> gutter=${gutterDepth.toFixed(2)}m -> inner=${innerBarDepth.toFixed(2)}m)`);
}

function testCleanDawnFace() {
  const settings = new GameSettings();
  const wf = new WaveField(settings);
  const pts = wf.getActivePeelPoints(15.0);
  assert.ok(pts.length > 0);
  const p = pts[0];
  const sample = wf.evaluateRaw(p.x - 10.0, p.z + 4.0, 15.0);
  assert.ok(sample.foam < 0.16, `Expected clean dawn face foam < 0.16 (got ${sample.foam.toFixed(3)})`);
  assert.ok(sample.faceEnergy > 0.30, `Expected strong sandbar face energy > 0.30 (got ${sample.faceEnergy.toFixed(3)})`);
  console.log(`PASS 2: Glassy dawn sandbar face (foam=${sample.foam.toFixed(3)}, energy=${sample.faceEnergy.toFixed(2)})`);
}

function testFinlessAlaiaDropInAndSkim() {
  const settings = new GameSettings();
  const wf = new WaveField(settings);
  const board = new SupBoard(wf, null, settings);
  assert.ok(board.finLateralGrip <= 4.5, `Expected low finless lateral grip <= 4.5 (got ${board.finLateralGrip})`);

  let maxSpeed = 0;
  const startPos = board.position.clone();
  for (let i = 0; i < 650; i++) {
    wf.step(1 / 60);
    board.step(1 / 60);
    maxSpeed = Math.max(maxSpeed, board.velocity.length());
  }
  const travel = board.position.distanceTo(startPos);
  assert.ok(maxSpeed > 8.0, `Expected fast 5'4" Alaia skim speed > 8.0 m/s (got ${maxSpeed.toFixed(2)})`);
  assert.ok(travel > 25.0, `Expected long sandbar travel > 25m (got ${travel.toFixed(2)}m)`);
  console.log(`PASS 3: 5'4" Finless Alaia drop-in & skim (maxSpeed=${maxSpeed.toFixed(2)} m/s, travel=${travel.toFixed(2)}m)`);
}

function testAlaiaPumpAndDrift() {
  function runCase(pumpWave) {
    const settings = new GameSettings();
    const wf = new WaveField(settings);
    const board = new SupBoard(wf, null, settings);
    let maxPump = 0;
    let peakSpeed = 0;
    for (let i = 0; i < 520; i++) {
      wf.step(1 / 60);
      if (pumpWave && !board.isWaitingOutBack) {
        board.armCarveInput = Math.sin(i * 0.15) * 0.65;
      } else {
        board.armCarveInput = 0.0;
      }
      board.step(1 / 60);
      maxPump = Math.max(maxPump, board.pumpBoost);
      peakSpeed = Math.max(peakSpeed, board.velocity.length());
    }
    return { maxPump, peakSpeed };
  }

  const straight = runCase(false);
  const pumped = runCase(true);
  assert.ok(pumped.maxPump > 0.35, `Expected rail-to-rail skim to build pumpBoost > 0.35 (got ${pumped.maxPump.toFixed(2)})`);
  assert.ok(pumped.peakSpeed > straight.peakSpeed + 0.35, `Expected pumped speed (${pumped.peakSpeed.toFixed(2)}) > straight (${straight.peakSpeed.toFixed(2)})`);
  console.log(`PASS 4: Finless Alaia rail pump (pump=${pumped.maxPump.toFixed(2)}, straight=${straight.peakSpeed.toFixed(2)} m/s -> pumped=${pumped.peakSpeed.toFixed(2)} m/s)`);
}

function testTriggerStallAndTrim() {
  function runWithTriggers(stall, trim) {
    const settings = new GameSettings();
    const wf = new WaveField(settings);
    const board = new SupBoard(wf, null, settings);
    let activeFrames = 0;
    let sumSpeed = 0;
    let samples = 0;
    for (let i = 0; i < 480; i++) {
      wf.step(1 / 60);
      if (!board.isWaitingOutBack) {
        activeFrames++;
        board.stallInput = stall;
        board.trimInput = trim;
      }
      board.step(1 / 60);
      if (activeFrames >= 30 && activeFrames <= 150) {
        sumSpeed += board.velocity.length();
        samples++;
      }
    }
    return samples > 0 ? sumSpeed / samples : 0;
  }

  const vStall = runWithTriggers(0.95, 0.0);
  const vNeutral = runWithTriggers(0.0, 0.0);
  const vTrim = runWithTriggers(0.0, 0.95);
  assert.ok(vStall < vNeutral - 0.8, `Expected stall (${vStall.toFixed(2)}) slower than neutral (${vNeutral.toFixed(2)})`);
  assert.ok(vTrim > vNeutral + 0.25, `Expected trim (${vTrim.toFixed(2)}) faster than neutral (${vNeutral.toFixed(2)})`);
  console.log(`PASS 5: Trigger stall/trim (stall=${vStall.toFixed(2)}, neutral=${vNeutral.toFixed(2)}, trim=${vTrim.toFixed(2)} m/s)`);
}

function testWavePresetScaling() {
  const settings = new GameSettings();
  const wf = new WaveField(settings);

  settings.wavePresetIndex = 0; // Dawn Skim (1.4m)
  const pts0 = wf.getActivePeelPoints(15.0);
  const hSmall = wf.sampleHeight(pts0[0].x - 5.0, pts0[0].z, 15.0);

  settings.wavePresetIndex = 3; // King Tide Bar (3.8m)
  const pts3 = wf.getActivePeelPoints(15.0);
  const hMax = wf.sampleHeight(pts3[0].x - 5.0, pts3[0].z, 15.0);

  assert.ok(hMax > hSmall * 2.0, `Expected King Tide Bar (${hMax.toFixed(2)}m) >> Dawn Skim (${hSmall.toFixed(2)}m)`);
  console.log(`PASS 6: Preset scaling (Dawn Skim=${hSmall.toFixed(2)}m -> King Tide Bar=${hMax.toFixed(2)}m)`);
}

testSandbarReformPeelAndBathymetry();
testCleanDawnFace();
testFinlessAlaiaDropInAndSkim();
testAlaiaPumpAndDrift();
testTriggerStallAndTrim();
testWavePresetScaling();
console.log('ALL SLIPSTREAM TESTS PASSED');
