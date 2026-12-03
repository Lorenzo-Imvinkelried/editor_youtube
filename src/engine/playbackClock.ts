/**
 * Responsabilidad Única: Mantener el reloj de reproducción de alta frecuencia (60 FPS)
 * fuera del estado de React mediante un patrón pub/sub liviano, evitando re-renders
 * globales del árbol UI mientras el visor de canvas y la barra de tiempo siguen fluidos.
 */

export type PlaybackClockListener = (timeSeconds: number) => void;

export class PlaybackClock {
  private currentTime = 0;
  private readonly listeners = new Set<PlaybackClockListener>();

  getTime(): number {
    return this.currentTime;
  }

  setTime(timeSeconds: number): void {
    const safe = Number.isFinite(timeSeconds) ? Math.max(0, timeSeconds) : 0;
    if (safe === this.currentTime) return;
    this.currentTime = safe;
    this.notify();
  }

  /** Re-emite el instante actual a los suscriptores (útil al reiniciar en 0 o cambiar de proyecto). */
  emit(): void {
    this.notify();
  }

  subscribe(listener: PlaybackClockListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.currentTime);
    }
  }
}
