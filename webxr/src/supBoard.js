import { buildQuiverBoardMeshGroup } from './boardBuilder.js';
import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Slipstream — 5'4" Hand-Shaped Paulownia Finless Alaia:
 * - Zero fins! Ultra-thin oiled Paulownia timber deck with sharp wooden rails.
 * - Signature Drift & Skim Physics: low finLateralGrip (4.0) lets hard carves kick the tail into
 *   a silky sideways drift across glassy dawn sandbars, locking back in when you flatten out.
 */
export class SupBoard {
  constructor(waveField, coastalEnv, settings) {
    this.waveField = waveField;
    this.coastalEnv = coastalEnv;
    this.settings = settings;

    this.boardLength = 1.63; // 5'4" Finless Paulownia Alaia
    this.boardWidth = 0.44;

    this.gravitySlopeGain = 28.0;
    this.planingBoostGain = 25.8;
    this.forwardDragCoeff = 0.115; // Frictionless wooden skim!
    this.finLateralGrip = 4.0; // Finless tail-drift & skate-on-water slide!
    this.carveTurnGain = 0.72; // Loose, lively finless pivot
    this.yawDamping = 3.1;
    this.maxSurfSpeed = 16.2;

    this.group = new THREE.Group();
    this.visualRoot = new THREE.Group();
    this.group.add(this.visualRoot);

    this.velocity = new THREE.Vector3();
    this.yaw = Math.PI - 0.24;
    this.yawRate = 0.0;
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.deckHeightY = 0.0;

    this.armCarveInput = 0.0;
    this._prevCarveInput = 0.0;
    this.pumpBoost = 0.0;
    this.armSpreadFactor = 0.8;
    this.assistYawInput = 0.0;
    this.stallInput = 0.0;
    this.trimInput = 0.0;

    this.isWaitingOutBack = true;
    this.isRidingWave = false;
    this.isInBarrel = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._bayIdleTimer = 0.0;
    this._curtainCooldown = 0.0;
    this._balance = 1.0;
    this._lastFramePos = new THREE.Vector3();

    this.onWaveCaught = null;
    this.onBarrelEntered = null;
    this.onBarrelExited = null;
    this.onFoamCurtainHit = null;
    this.onWipedOut = null;
    this.onReset = null;
    this.onBuoyBounce = null;
    this._buoyCooldown = 0.0;

    this._buildVisual();
    this._activeBoardId = this.settings ? this.settings.selectedBoardId : null;
    this._isFinlessDrift = this._activeBoardId === 'alaia-54';
    if (this.settings && this.settings.onChange) {
      this.settings.onChange(() => {
        if (this.settings.selectedBoardId && this.settings.selectedBoardId !== this._activeBoardId) {
          this.applyBoardSpec(this.settings.getBoardSpec());
        }
      });
    }
    this._buildWakeSpray();
    this.resetToLineup();

    if (this.settings) {
      this.settings.onChange(() => this.resetToLineup());
    }
  }

  get position() {
    return this.group.position;
  }

  getForwardXZ() {
    return new THREE.Vector3(-Math.sin(this.yaw), 0.0, -Math.cos(this.yaw)).normalize();
  }

  getRightXZ() {
    return new THREE.Vector3(Math.cos(this.yaw), 0.0, -Math.sin(this.yaw)).normalize();
  }

  resetToLineup() {
    const bdir = this.settings ? this.settings.breakDirection : 1.0;
    if (this.waveField) {
      const spawn = this.waveField.getLineupSpawnPosition();
      this.group.position.copy(spawn);
      this.deckHeightY = spawn.y;
    } else {
      this.group.position.set(14.0 * bdir, 0.0, -18.0);
      this.deckHeightY = 0.0;
    }

    this.yaw = Math.PI - 0.24 * bdir;
    this.yawRate = 0.0;
    this.velocity.set(0, 0, 0);
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.stallInput = 0.0;
    this.trimInput = 0.0;
    this.pumpBoost = 0.0;
    this._prevCarveInput = 0.0;
    this.isWaitingOutBack = true;
    this.isRidingWave = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._bayIdleTimer = 0.0;
    this._curtainCooldown = 0.0;
    this._balance = 1.0;
    this._lastFramePos.copy(this.group.position);
    this._applyVisualTransform();

    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'OUT BACK';
      this.settings.pumpBoost = 0.0;
      this.settings.balanceStability = 1.0;
    }
    if (this.onReset) this.onReset();
  }

  triggerWipeout(reason = 'wave') {
    if (this.isWipedOut) return;
    this.isWipedOut = true;
    this._wipeoutTimer = 1.55;
    this.isRidingWave = false;
    this.isWaitingOutBack = false;
    this.pumpBoost = 0.0;
    this.velocity.multiplyScalar(reason === 'rock' ? -0.18 : 0.28);
    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'WIPEOUT';
      this.settings.pumpBoost = 0.0;
    }
    if (this.onWipedOut) this.onWipedOut(reason);
  }

  step(delta) {
    if (!this.waveField) return;
    const fwd = this.getForwardXZ();
    const right = this.getRightXZ();

    const pos = this.group.position;
    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;

    const sCenter = this.waveField.sampleFull(pos.x, pos.z);
    const hNose = this.waveField.sampleHeight(pos.x + fwd.x * halfL, pos.z + fwd.z * halfL);
    const hTail = this.waveField.sampleHeight(pos.x - fwd.x * halfL, pos.z - fwd.z * halfL);
    const hRight = this.waveField.sampleHeight(pos.x + right.x * halfW, pos.z + right.z * halfW);
    const hLeft = this.waveField.sampleHeight(pos.x - right.x * halfW, pos.z - right.z * halfW);

    const waveH = sCenter.height;
    const waterVel = sCenter.waterVelocity;
    const foam = sCenter.foam;
    const faceEnergy = sCenter.faceEnergy;

    if (this.isWipedOut) {
      this._wipeoutTimer -= delta;
      this.velocity.lerp(waterVel.clone().multiplyScalar(0.25), clamp(delta * 4.0, 0, 1));
      this.yawRate = lerp(this.yawRate, 0.0, clamp(delta * 4.0, 0, 1));
      this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
      if (this._wipeoutTimer <= 0.0) {
        this.resetToLineup();
      }
      return;
    }

    const pitchSlope = (hTail - hNose) / (2.0 * halfL);
    const rollSlope = (hLeft - hRight) / (2.0 * halfW);

    // Early, effortless Mini Mal glide entry!
    if (this.isWaitingOutBack) {
      const lineupPos = this.waveField.getLineupSpawnPosition();
      const bdir = this.settings ? this.settings.breakDirection : 1.0;
      const targetYaw = Math.PI - 0.24 * bdir;

      if ((faceEnergy > 0.12 && pitchSlope > 0.025) || (waveH > 0.60 && pitchSlope > 0.05)) {
        this.isWaitingOutBack = false;
        this.velocity.copy(fwd.clone().multiplyScalar(7.4));
      } else {
        pos.x = lerp(pos.x, lineupPos.x, clamp(delta * 1.8, 0, 1));
        pos.z = lerp(pos.z, lineupPos.z, clamp(delta * 1.8, 0, 1));
        this.yaw = lerp(this.yaw, targetYaw, clamp(delta * 2.5, 0, 1));
        this.velocity.multiplyScalar(Math.exp(-3.0 * delta));
        this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
        return;
      }
    }

    const stall = clamp(this.stallInput, 0.0, 1.0);
    const trim = clamp(this.trimInput, 0.0, 1.0);
    const carveSens = this.settings ? this.settings.carveSensitivity : 1.05;
    const effCarve = clamp(this.armCarveInput * carveSens, -1.5, 1.5);

    // Rail-to-Rail Kinetic Exchange ("trading rail for rail")
    const carveRate = Math.abs(effCarve - this._prevCarveInput) / Math.max(delta, 0.008);
    this._prevCarveInput = effCarve;
    const onWaveSupport = faceEnergy > 0.12 || this.isRidingWave;
    if (onWaveSupport && stall < 0.25) {
      const transitionGain = clamp((carveRate - 0.32) * 0.36, 0.0, 1.2);
      const railEngageGain = Math.abs(effCarve) > 0.26 ? Math.abs(effCarve) * 0.18 : 0.0;
      this.pumpBoost = clamp(this.pumpBoost + (transitionGain + railEngageGain) * delta, 0.0, 1.0);
    }
    this.pumpBoost *= Math.exp(-(0.45 + stall * 1.6) * delta);

    const relVel = this.velocity.clone().addScaledVector(waterVel, -0.55);
    const vFwd = relVel.dot(fwd);
    const vLat = relVel.dot(right);
    const speedFwd = this.velocity.dot(fwd);

    const accel = new THREE.Vector3();
    const stallDriveScale = 1.0 - stall * 0.44;
    accel.addScaledVector(fwd, pitchSlope * this.gravitySlopeGain * stallDriveScale);
    accel.addScaledVector(right, rollSlope * this.gravitySlopeGain * 0.35);

    if (faceEnergy > 0.13 && pitchSlope > 0.02) {
      const catchBoost = faceEnergy * clamp(pitchSlope * 3.0, 0.24, 1.45) * this.planingBoostGain * stallDriveScale;
      accel.addScaledVector(fwd, catchBoost);
      accel.z += faceEnergy * 3.1 * stallDriveScale;
    }

    if (this.pumpBoost > 0.03 && onWaveSupport) {
      const waveSupport = clamp(faceEnergy * 2.2 + 0.35, 0.35, 1.0);
      accel.addScaledVector(fwd, this.pumpBoost * 4.4 * waveSupport * stallDriveScale);
    }

    if (trim > 0.02 && onWaveSupport) {
      const waveSupport = clamp(faceEnergy * 2.2 + 0.35, 0.35, 1.0);
      accel.addScaledVector(fwd, trim * 5.0 * waveSupport);
    }

    if (foam > 0.55) {
      accel.z += foam * 2.2;
    }

    const effForwardDrag = this.forwardDragCoeff * (1.0 - trim * 0.26 - this.pumpBoost * 0.20) + stall * 1.48;
    const effQuadDrag = 0.013 * (1.0 - trim * 0.22 - this.pumpBoost * 0.18) + stall * 0.072;
    // Dynamic finless rail-bite: drifts sideways on hard carves, locks back in when trimming flat!
    const carveLoosen = clamp(Math.abs(effCarve), 0.0, 1.0) * 0.32;
    const effFinGrip = this.finLateralGrip * (1.0 + trim * 0.42 - carveLoosen + stall * 0.45);
    accel.addScaledVector(fwd, -(vFwd * effForwardDrag + vFwd * Math.abs(vFwd) * effQuadDrag));
    accel.addScaledVector(right, -(vLat * effFinGrip));

    const speedForCarve = clamp(Math.abs(speedFwd), 0.0, 14.0);
    const carveYawAccel = -effCarve * (0.86 + speedForCarve * this.carveTurnGain);
    const assistYawAccel = -this.assistYawInput * 1.50;

    this.yawRate += (carveYawAccel + assistYawAccel) * delta;
    this.yawRate *= Math.exp(-this.yawDamping * delta);
    this.yawRate = clamp(this.yawRate, -2.9, 2.9);
    this.yaw = wrapAngle(this.yaw + this.yawRate * delta);

    this.velocity.addScaledVector(accel, delta);
    this.velocity.y = 0.0;
    const horizSpeed = this.velocity.length();
    const effMaxSpeed = this.maxSurfSpeed + trim * 1.6 + this.pumpBoost * 2.5;
    if (horizSpeed > effMaxSpeed) {
      this.velocity.multiplyScalar(effMaxSpeed / horizSpeed);
    }

    this._buoyCooldown = Math.max(0.0, this._buoyCooldown - delta);
    if (this.coastalEnv && this.coastalEnv.lineupBuoy) {
      const buoyPos = this.coastalEnv.lineupBuoy.position;
      const dx = pos.x - buoyPos.x;
      const dz = pos.z - buoyPos.z;
      const hullR = this.coastalEnv.lineupBuoyRadius || 1.18;
      const buoyRad = hullR + Math.max(this.boardWidth * 0.95, 0.55);
      const dist = Math.hypot(dx, dz);
      if (dist < buoyRad) {
        const nx = dist > 0.001 ? dx / dist : 0.0;
        const nz = dist > 0.001 ? dz / dist : -1.0;
        pos.x = buoyPos.x + nx * (buoyRad + 0.06);
        pos.z = buoyPos.z + nz * (buoyRad + 0.06);
        const vn = this.velocity.x * nx + this.velocity.z * nz;
        const impactSpeed = Math.max(Math.abs(vn), this.velocity.length() * 0.5, 2.2);
        if (vn < 0.0) {
          const bounceImpulse = -1.65 * vn;
          this.velocity.x += nx * bounceImpulse;
          this.velocity.z += nz * bounceImpulse;
        }
        const newVn = this.velocity.x * nx + this.velocity.z * nz;
        if (newVn < 3.4) {
          this.velocity.x += nx * (3.4 - newVn);
          this.velocity.z += nz * (3.4 - newVn);
        }
        const crossSpin = fwd.x * nz - fwd.z * nx;
        this.yawRate = clamp(this.yawRate + Math.sign(crossSpin || 1) * 1.15, -3.2, 3.2);
        this.visualRoll = clamp(this.visualRoll + Math.sign(crossSpin || 1) * 0.22, -0.7, 0.7);
        if (this._buoyCooldown <= 0.0) {
          this._buoyCooldown = 0.45;
          if (this.coastalEnv.triggerBuoyBump) {
            this.coastalEnv.triggerBuoyBump(nx, nz, clamp(impactSpeed / 5.5, 0.5, 1.35));
          }
          if (this.onBuoyBounce) {
            this.onBuoyBounce(impactSpeed);
          }
        }
      }
    }

    if (this.coastalEnv && this.coastalEnv.rockColliders) {
      for (const rock of this.coastalEnv.rockColliders) {
        const dx = pos.x - rock.x;
        const dz = pos.z - rock.z;
        const rad = rock.r + 1.50;
        const dist = Math.hypot(dx, dz);
        if (dist < rad) {
          const nx = dist > 0.001 ? dx / dist : 0.0;
          const nz = dist > 0.001 ? dz / dist : -1.0;
          pos.x = rock.x + nx * rad;
          pos.z = rock.z + nz * rad;
          this.triggerWipeout('rock');
          break;
        }
      }
    }

    let drain = 0.0;
    const spreadBonus = 1.0 - clamp(this.armSpreadFactor, 0.0, 1.0) * 0.45;
    if (foam > 0.82 && Math.abs(effCarve) > 0.90) {
      drain += 0.62 * spreadBonus;
    }
    if (foam > 0.92 && speedFwd < 2.2) {
      drain += 0.50;
    }

    if (drain > 0.0) this._balance = Math.max(0.0, this._balance - drain * delta);
    else this._balance = Math.min(1.0, this._balance + 0.50 * delta);

    if (this._balance <= 0.02) {
      this.triggerWipeout();
    }

    const ridingNow =
      (faceEnergy > 0.18 && speedFwd > 3.6) ||
      (this.isRidingWave && speedFwd > 2.6 && (faceEnergy > 0.09 || foam > 0.25));
    if (ridingNow && !this.isRidingWave) {
      this.isRidingWave = true;
      if (this.settings) this.settings.wavesCaught += 1;
      if (this.onWaveCaught) this.onWaveCaught();
    } else if (!ridingNow && this.isRidingWave) {
      this.isRidingWave = false;
      this.isInBarrel = false;
      if (this.settings) this.settings.recordRideFinished();
    }

    if (!this.isRidingWave && !this.isWaitingOutBack && (pos.z > 204.0 || speedFwd < 1.5)) {
      this._bayIdleTimer += delta;
      if (this._bayIdleTimer > 2.8) {
        this.resetToLineup();
        return;
      }
    } else {
      this._bayIdleTimer = 0.0;
    }

    this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
  }

  _finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy) {
    const pos = this.group.position;
    pos.x = clamp(pos.x + this.velocity.x * delta, -255.0, 255.0);
    pos.z = clamp(pos.z + this.velocity.z * delta, -90.0, 232.0);
    this.deckHeightY = lerp(this.deckHeightY, waveH + 0.046, clamp(delta * 14.5, 0, 1));
    pos.y = this.deckHeightY;

    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;
    const speedFactor = clamp(this.velocity.length() / 7.5, 0.15, 1.0);
    const weightShiftPitch = (this.stallInput * 0.17 - this.trimInput * 0.08) * speedFactor;
    const targetPitch = clamp(Math.atan2(hNose - hTail, 2.0 * halfL) + weightShiftPitch, -0.78, 0.72);
    const targetRollWave = Math.atan2(hLeft - hRight, 2.0 * halfW);
    const carveBank = -this.armCarveInput * speedFactor * 0.42;
    const targetRoll = clamp(targetRollWave + carveBank, -0.68, 0.68);

    this.visualPitch = lerp(this.visualPitch, targetPitch, clamp(delta * 11.0, 0, 1));
    this.visualRoll = lerp(this.visualRoll, targetRoll, clamp(delta * 11.0, 0, 1));
    this._applyVisualTransform();
    this._updateWakeSpray(delta);

    const speed = this.velocity.length();
    if (this.settings) {
      this.settings.boardSpeedMps = speed;
      this.settings.pumpBoost = this.pumpBoost;
      this.settings.balanceStability = this._balance;
      if (speed > this.settings.topSpeedMps) this.settings.topSpeedMps = speed;
      if (this.isWipedOut) {
        this.settings.rideState = 'WIPEOUT';
      } else if (this.isRidingWave && (Math.abs(this.armCarveInput) > 0.42 || this.pumpBoost > 0.42)) {
        this.settings.rideState = 'DRIFTING!';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (this.isRidingWave) {
        this.settings.rideState = 'SKIMMING';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (this.isWaitingOutBack) {
        this.settings.rideState = 'OUT BACK';
      } else if (faceEnergy > 0.14 && this.velocity.dot(fwd) > 2.0) {
        this.settings.rideState = 'DROP-IN';
      } else {
        this.settings.rideState = 'CRUISING';
      }
    }
    this._lastFramePos.copy(pos);
  }

  _applyVisualTransform() {
    this.group.rotation.set(0, this.yaw, 0);
    this.visualRoot.rotation.set(this.visualPitch, 0, this.visualRoll);
  }

  applyBoardSpec(spec) {
    if (!spec) return;
    this._activeBoardId = spec.id;
    this.boardLength = spec.length;
    this.boardWidth = spec.width;
    if (spec.physics) {
      this.gravitySlopeGain = spec.physics.gravitySlopeGain;
      this.planingBoostGain = spec.physics.planingBoostGain;
      this.forwardDragCoeff = spec.physics.forwardDragCoeff;
      this.finLateralGrip = spec.physics.finLateralGrip;
      this.carveTurnGain = spec.physics.carveTurnGain;
      this.yawDamping = spec.physics.yawDamping;
      this.maxSurfSpeed = spec.physics.maxSurfSpeed;
      this._isFinlessDrift = Boolean(spec.physics.finlessDrift);
    }
    for (let i = this.visualRoot.children.length - 1; i >= 0; i--) {
      const child = this.visualRoot.children[i];
      if (child !== this._wakeMesh) {
        this.visualRoot.remove(child);
      }
    }
    this.visualRoot.add(buildQuiverBoardMeshGroup(spec));
  }

  _buildVisual() {
    // 5'4" Hand-Shaped Paulownia Finless Alaia (ZERO FINS — pure oiled hardwood timber!)
    const hullGeo = this._createSurfboardGeometry();
    const { albedoTex, roughTex } = this._createBoardTextures();

    const hullMat = new THREE.MeshPhysicalMaterial({
      color: albedoTex ? 0xffffff : 0xc89a64,
      map: albedoTex || null,
      roughnessMap: roughTex || null,
      roughness: roughTex ? 1.0 : 0.34,
      metalness: 0.02,
      clearcoat: 0.42, // Hand-rubbed linseed & beeswax oil sheen (not glossy polyester!)
      clearcoatRoughness: 0.28,
    });
    const hullMesh = new THREE.Mesh(hullGeo, hullMat);
    this.visualRoot.add(hullMesh);
  }

  _createBoardTextures() {
    if (typeof document === 'undefined') return { albedoTex: null, roughTex: null };

    const W = 1024;
    const H = 512;

    // --- 1. Albedo Canvas: Hand-Shaped Oiled Paulownia Wood Grain & Charred Edge Rails ---
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    const baseGrad = ctx.createLinearGradient(0, 0, 0, H);
    baseGrad.addColorStop(0.0, '#4f321e');
    baseGrad.addColorStop(0.10, '#8d5d38');
    baseGrad.addColorStop(0.24, '#c79761');
    baseGrad.addColorStop(0.50, '#d8ad78');
    baseGrad.addColorStop(0.76, '#c79761');
    baseGrad.addColorStop(0.90, '#8d5d38');
    baseGrad.addColorStop(1.0, '#4f321e');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    // Organic longitudinal Paulownia timber grain bands
    for (let y = 0; y < H; y += 3) {
      const wave = Math.sin(y * 0.065) * 0.5 + 0.5;
      ctx.fillStyle = `rgba(74, 44, 22, ${(0.04 + wave * 0.08).toFixed(3)})`;
      ctx.fillRect(0, y, W, 1.8);
    }

    // Center darker cedar glue-line + minimalist burned Hawaiian-inspired deck stripe
    const cy = H * 0.5;
    ctx.fillStyle = '#5c341a';
    ctx.fillRect(0, cy - 3, W, 6);
    ctx.fillStyle = '#3a1f10';
    ctx.fillRect(W * 0.16, 0, W * 0.014, H);
    ctx.fillRect(W * 0.84, 0, W * 0.014, H);

    // Subtle burned-in wood shaper brand facing the surfer
    ctx.save();
    ctx.translate(W * 0.30, cy);
    ctx.rotate(Math.PI * 0.5);
    ctx.strokeStyle = '#3a1f10';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, 62, 30, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#3a1f10';
    ctx.font = 'bold 16px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SLIPSTREAM', 0, -6);
    ctx.font = 'bold 9.5px monospace';
    ctx.fillText("5'4\" FINLESS ALAIA", 0, 10);
    ctx.restore();

    // Subtle beeswax deck texture
    for (let i = 0; i < 480; i++) {
      const wx = W * (0.30 + ((i * 73) % 480) / 1000.0);
      const wy = H * (0.16 + ((i * 197) % 680) / 1000.0);
      const r = 1.4 + (i % 4) * 1.2;
      ctx.fillStyle = `rgba(252, 240, 214, ${(0.09 + (i % 4) * 0.025).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(wx, wy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const rc = document.createElement('canvas');
    rc.width = 512;
    rc.height = 256;
    const rctx = rc.getContext('2d');
    rctx.fillStyle = '#484848';
    rctx.fillRect(0, 0, 512, 256);

    for (let i = 0; i < 900; i++) {
      const wx = 512 * (0.30 + ((i * 79) % 480) / 1000.0);
      const wy = 256 * (0.16 + ((i * 193) % 680) / 1000.0);
      const r = 2.0 + (i % 4) * 1.5;
      rctx.fillStyle = `rgba(218, 218, 218, ${(0.32 + (i % 4) * 0.10).toFixed(2)})`;
      rctx.beginPath();
      rctx.arc(wx, wy, r, 0, Math.PI * 2);
      rctx.fill();
    }

    const albedoTex = new THREE.CanvasTexture(c);
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.anisotropy = 4;

    const roughTex = new THREE.CanvasTexture(rc);
    roughTex.anisotropy = 4;

    return { albedoTex, roughTex };
  }

  _createSurfboardGeometry() {
    // 13-station x 24-ring lofted 5'4" Thin Wooden Finless Alaia (wide round nose, parallel rails, square-pin tail)
    const stations = [
      { z: -0.82, hw: 0.072, rk: 0.048, th: 0.016 }, // Thin low-rocker wooden alaia nose
      { z: -0.74, hw: 0.156, rk: 0.028, th: 0.022 },
      { z: -0.62, hw: 0.204, rk: 0.014, th: 0.028 },
      { z: -0.46, hw: 0.218, rk: 0.006, th: 0.032 },
      { z: -0.28, hw: 0.220, rk: 0.002, th: 0.034 }, // Parallel skim rails
      { z: -0.08, hw: 0.218, rk: 0.000, th: 0.034 },
      { z:  0.12, hw: 0.214, rk: 0.000, th: 0.032 },
      { z:  0.30, hw: 0.206, rk: 0.002, th: 0.030 },
      { z:  0.48, hw: 0.194, rk: 0.005, th: 0.026 },
      { z:  0.62, hw: 0.178, rk: 0.009, th: 0.022 },
      { z:  0.72, hw: 0.160, rk: 0.013, th: 0.018 },
      { z:  0.78, hw: 0.138, rk: 0.016, th: 0.015 },
      { z:  0.82, hw: 0.118, rk: 0.018, th: 0.013 }, // Classic square-cut alaia tail
    ];
    const ringPts = 24;
    const zMin = stations[0].z;
    const zMax = stations[stations.length - 1].z;

    const verts = [];
    const uvs = [];
    const indices = [];

    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const u = (st.z - zMin) / (zMax - zMin);
      const ht = st.th * 0.5;
      for (let j = 0; j < ringPts; j++) {
        const ang = (j / ringPts) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const x = ca * st.hw;
        let y = sa * ht + st.rk;
        if (sa > 0) y = lerp(y, st.rk + ht * 0.88, 0.40);
        else y = lerp(y, st.rk - ht * 0.84, 0.22);

        verts.push(x, y, st.z);
        const v = (x / Math.max(st.hw, 0.04)) * 0.46 + 0.5;
        uvs.push(clamp(u, 0, 1), clamp(v, 0, 1));
      }
    }

    for (let i = 0; i < stations.length - 1; i++) {
      for (let j = 0; j < ringPts; j++) {
        const jn = (j + 1) % ringPts;
        const a = i * ringPts + j;
        const b = (i + 1) * ringPts + j;
        const c = (i + 1) * ringPts + jn;
        const d = i * ringPts + jn;
        indices.push(a, c, b);
        indices.push(a, d, c);
      }
    }

    const noseIdx = verts.length / 3;
    verts.push(0, stations[0].rk + 0.008, zMin - 0.024);
    uvs.push(0.0, 0.5);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(noseIdx, j, jn);
    }

    const tailIdx = verts.length / 3;
    const last = stations.length - 1;
    verts.push(0, stations[last].rk + 0.004, zMax + 0.014);
    uvs.push(1.0, 0.5);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(tailIdx, last * ringPts + jn, last * ringPts + j);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  _buildWakeSpray() {
    this._wakeCount = 60;
    const geo = new THREE.IcosahedronGeometry(0.082, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfffaf0,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this._wakeMesh = new THREE.InstancedMesh(geo, mat, this._wakeCount);
    this._wakeMesh.frustumCulled = false;
    this._wakeData = [];
    for (let i = 0; i < this._wakeCount; i++) {
      this._wakeData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: Math.random() });
    }
    this._dummy = new THREE.Object3D();
    this.visualRoot.add(this._wakeMesh);
  }

  _updateWakeSpray(delta) {
    const speed = this.velocity.length();
    const stall = clamp(this.stallInput, 0.0, 1.0);
    const carveMag = Math.abs(this.armCarveInput);
    const carveDir = Math.sign(this.armCarveInput || 0);
    const active = speed > 2.2 && !this.isWipedOut;

    for (let i = 0; i < this._wakeCount; i++) {
      const w = this._wakeData[i];
      w.life += delta * (2.0 + stall * 0.8 + carveMag * 0.65);
      if (w.life >= 1.0 && active) {
        const fanBias = carveMag > 0.24 ? -carveDir * (0.20 + carveMag * 0.28) : 0.0;
        w.pos.set(
          fanBias + (Math.random() - 0.5) * (0.38 + stall * 0.26),
          0.02,
          0.88 + Math.random() * 0.24
        );
        w.vel.set(
          fanBias * (2.4 + speed * 0.22) + (Math.random() - 0.5) * (1.4 + stall * 1.2),
          0.80 + Math.random() * 1.35 + carveMag * 1.20 + stall * 1.15,
          1.2 + speed * 0.30 + stall * 0.85
        );
        w.life = 0.0;
      } else {
        w.vel.y -= 6.2 * delta;
        w.pos.addScaledVector(w.vel, delta);
      }
      const sc = active
        ? Math.sin(Math.min(w.life, 1.0) * Math.PI) * (1.16 + carveMag * 0.80 + stall * 0.75)
        : 0.001;
      this._dummy.position.copy(w.pos);
      this._dummy.scale.setScalar(Math.max(sc, 0.001));
      this._dummy.updateMatrix();
      this._wakeMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._wakeMesh.instanceMatrix.needsUpdate = true;
  }
}
