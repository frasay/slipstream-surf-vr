import { BOARD_QUIVER, getBoardSpec } from './boardQuiver.js';

/**
 * Slipstream — SURF VR Settings:
 * - 4 luminous pale-rose dawn sandbar reform presets (1.4m -> 3.8m)
 * - Right-Hander default over two-stage outer-bar -> gutter -> inner-sandbank reform
 * - Independent Sound & Dawn Acoustic-Ambient Soundtrack toggles
 */
export const WAVE_PRESETS = [
  { name: 'Dawn Skim (1.4m)', scale: 0.64, steepness: 0.98 },
  { name: 'Sandbar Reform (2.2m)', scale: 1.00, steepness: 1.08 },
  { name: 'Outer Bank (3.0m)', scale: 1.36, steepness: 1.16 },
  { name: 'King Tide Bar (3.8m)', scale: 1.72, steepness: 1.22 },
];

export class GameSettings {
  constructor() {
    this.wavePresetIndex = 1; // Sandbar Reform (2.2m) default
    this.breakDirection = 1.0; // +1 = Right-Hander
    this.carveSensitivity = 1.0;
    this.horizonTiltFactor = 0.0;
    this.soundEnabled = true;
    this.songEnabled = true;
    this.songTitle = 'Slipstream';

    this.rideState = 'OUT BACK';
    this.boardSpeedMps = 0.0;
    this.topSpeedMps = 0.0;
    this.currentRideTime = 0.0;
    this.bestRideTime = 0.0;
    this.currentRideDistance = 0.0;
    this.bestRideDistance = 0.0;
    this.wavesCaught = 0;
    this.nextWaveEta = 0.0;
    this.isVrActive = false;

    this.defaultBoardId = 'alaia-54';
    this.selectedBoardId = this.defaultBoardId;
    this._listeners = [];
  }

  onChange(fn) {
    this._listeners.push(fn);
  }

  _emit() {
    for (const fn of this._listeners) fn(this);
  }

  getWavePreset() {
    return WAVE_PRESETS[this.wavePresetIndex] || WAVE_PRESETS[1];
  }

  getWavePresetName() {
    return this.getWavePreset().name;
  }

  getWaveHeightScale() {
    return this.getWavePreset().scale;
  }

  getWaveSteepness() {
    return this.getWavePreset().steepness;
  }

  cycleWavePreset() {
    this.wavePresetIndex = (this.wavePresetIndex + 1) % WAVE_PRESETS.length;
    this._emit();
  }

  toggleBreakDirection() {
    this.breakDirection = -this.breakDirection;
    this._emit();
  }

  cycleCarveSensitivity() {
    const levels = [0.75, 1.0, 1.25, 1.5];
    const idx = levels.findIndex((v) => Math.abs(v - this.carveSensitivity) < 0.05);
    this.carveSensitivity = levels[(idx + 1) % levels.length];
    this._emit();
  }

  cycleHorizonTilt() {
    const levels = [0.0, 0.25, 0.5];
    const idx = levels.findIndex((v) => Math.abs(v - this.horizonTiltFactor) < 0.05);
    this.horizonTiltFactor = levels[(idx + 1) % levels.length];
    this._emit();
  }

  toggleSound() {
    this.soundEnabled = !this.soundEnabled;
    this._emit();
  }

  toggleSong() {
    this.songEnabled = !this.songEnabled;
    this._emit();
  }

  recordRideFinished() {
    if (this.currentRideTime > this.bestRideTime) {
      this.bestRideTime = this.currentRideTime;
    }
    if (this.currentRideDistance > this.bestRideDistance) {
      this.bestRideDistance = this.currentRideDistance;
    }
    this.currentRideTime = 0.0;
    this.currentRideDistance = 0.0;
  }

  getBoardSpec() {
    return getBoardSpec(this.selectedBoardId || this.defaultBoardId);
  }

  setBoardById(boardId) {
    if (!boardId || boardId === this.selectedBoardId) return;
    this.selectedBoardId = boardId;
    this._emit();
  }

  cycleBoard(dir = 1) {
    const idx = BOARD_QUIVER.findIndex((b) => b.id === this.selectedBoardId);
    const next = ((idx + dir) % BOARD_QUIVER.length + BOARD_QUIVER.length) % BOARD_QUIVER.length;
    this.selectedBoardId = BOARD_QUIVER[next].id;
    this._emit();
  }
}
