import type { GameEvent } from '../simulation/types';

/** Original, procedural Web Audio cues. No recorded or third-party audio is used. */
export class SoundManager {
  private context?: AudioContext;
  private volume = 0.35;
  private lastAttack = 0;
  private voices = 0;

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
  }

  unlock(): void {
    if (!this.context) this.context = new AudioContext();
    if (this.context.state === 'suspended') void this.context.resume();
  }

  handleEvents(events: GameEvent[]): void {
    for (const event of events) {
      if (event.type === 'attack') this.playAttack(event.kind);
      else if (event.type === 'gold') this.tone(660, 0.08, 'sine', 0.08);
      else if (event.type === 'unitReady' || event.type === 'buildingReady') this.tone(440, 0.09, 'triangle', 0.07);
      else if (event.type === 'eliminated') this.tone(130, 0.3, 'sawtooth', 0.08);
    }
  }

  click(): void {
    this.tone(280, 0.035, 'triangle', 0.035);
  }

  private playAttack(kind: 'melee' | 'arrow' | 'bolt' | 'siege'): void {
    const now = performance.now();
    if (now - this.lastAttack < 55 || this.voices >= 5) return;
    this.lastAttack = now;
    if (kind === 'melee') this.tone(110, 0.045, 'square', 0.025);
    else if (kind === 'arrow') this.tone(720, 0.035, 'sine', 0.018);
    else if (kind === 'bolt') this.tone(190, 0.07, 'triangle', 0.035);
    else this.tone(75, 0.18, 'sawtooth', 0.055);
  }

  private tone(frequency: number, duration: number, type: OscillatorType, gainValue: number): void {
    if (this.volume <= 0 || !this.context || this.context.state !== 'running') return;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    const now = this.context.currentTime;
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, frequency * 0.7), now + duration);
    gain.gain.setValueAtTime(gainValue * this.volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain);
    gain.connect(this.context.destination);
    this.voices += 1;
    oscillator.onended = () => {
      this.voices = Math.max(0, this.voices - 1);
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(now);
    oscillator.stop(now + duration);
  }

  destroy(): void {
    if (this.context) void this.context.close();
    this.context = undefined;
  }
}
