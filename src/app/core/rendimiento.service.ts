import { Injectable, inject } from '@angular/core';

import { RegistroService } from './registro.service';

export interface MedicionRendimiento {
  nombre: string;
  duracionMs: number;
  momento: string;
}

export interface ResumenMedicion {
  nombre: string;
  muestras: number;
  minimoMs: number;
  promedioMs: number;
  maximoMs: number;
  p95Ms: number;
  excedeUmbral: boolean;
}

export interface MuestraMemoria {
  usadoMB: number;
  limiteMB: number;
  porcentaje: number;
}

/**
 * Instrumentación de rendimiento. Es la contraparte en código del perfilador
 * de Android Studio: mientras el perfilador mide desde fuera (CPU, memoria,
 * red del proceso completo), este servicio mide desde dentro cuánto tarda cada
 * operación concreta de la aplicación.
 *
 * Se apoya en la API `User Timing` del estándar W3C (`performance.mark` y
 * `performance.measure`), de modo que las marcas que deja aparecen también en
 * la pestaña *Performance* de Chrome DevTools cuando se inspecciona el WebView
 * del emulador. Es decir: la misma instrumentación sirve para la medición
 * automática y para el análisis visual.
 *
 * Qué aporta frente a cronometrar a mano:
 *
 *  - Guarda todas las muestras y calcula mínimo, promedio, máximo y
 *    **percentil 95**. El promedio esconde los tirones; el p95 los muestra, y
 *    es el que delata una interfaz que se siente lenta aunque "en promedio"
 *    vaya bien.
 *  - Compara contra un **umbral por operación**. Si una operación lo supera,
 *    queda registrada como aviso, lo que convierte una regresión de
 *    rendimiento en algo que se puede detectar automáticamente en una prueba
 *    en vez de depender de que alguien la note.
 */
@Injectable({ providedIn: 'root' })
export class RendimientoService {
  /** Umbral por defecto: 16 ms es un cuadro a 60 fps. */
  private static readonly UMBRAL_POR_DEFECTO_MS = 16;

  private readonly registro = inject(RegistroService);
  private readonly mediciones = new Map<string, MedicionRendimiento[]>();
  private readonly umbrales = new Map<string, number>();

  /** Fija el tiempo máximo aceptable para una operación. */
  definirUmbral(nombre: string, umbralMs: number): void {
    this.umbrales.set(nombre, umbralMs);
  }

  /**
   * Cronometra una operación asíncrona, deja marcas de User Timing y devuelve
   * su resultado. Si la operación lanza, el tiempo igualmente se registra: un
   * fallo lento también es información útil.
   */
  async medir<T>(nombre: string, operacion: () => Promise<T>): Promise<T> {
    const marcaInicio = `${nombre}:inicio`;
    const marcaFin = `${nombre}:fin`;
    const inicio = this.ahora();

    this.marcar(marcaInicio);
    try {
      return await operacion();
    } finally {
      this.marcar(marcaFin);
      this.medirEntre(nombre, marcaInicio, marcaFin);
      this.anotar(nombre, this.ahora() - inicio);
    }
  }

  /** Igual que `medir`, para código síncrono. */
  medirSincrono<T>(nombre: string, operacion: () => T): T {
    const inicio = this.ahora();
    try {
      return operacion();
    } finally {
      this.anotar(nombre, this.ahora() - inicio);
    }
  }

  /** Registra una duración ya conocida (por ejemplo, la que informa un plugin). */
  anotar(nombre: string, duracionMs: number): void {
    const muestras = this.mediciones.get(nombre) ?? [];
    muestras.push({
      nombre,
      duracionMs: Math.round(duracionMs * 1000) / 1000,
      momento: new Date().toISOString(),
    });
    this.mediciones.set(nombre, muestras);

    const umbral = this.umbrales.get(nombre) ?? RendimientoService.UMBRAL_POR_DEFECTO_MS;
    if (duracionMs > umbral) {
      this.registro.aviso('Rendimiento', `"${nombre}" superó su umbral`, {
        duracionMs: Math.round(duracionMs),
        umbralMs: umbral,
      });
    } else {
      this.registro.debug('Rendimiento', `"${nombre}" en ${Math.round(duracionMs)} ms`);
    }
  }

  /** Estadísticas de una operación, o `null` si nunca se midió. */
  resumir(nombre: string): ResumenMedicion | null {
    const muestras = this.mediciones.get(nombre);
    if (!muestras?.length) {
      return null;
    }

    const duraciones = muestras.map((m) => m.duracionMs).sort((a, b) => a - b);
    const suma = duraciones.reduce((total, valor) => total + valor, 0);
    const umbral = this.umbrales.get(nombre) ?? RendimientoService.UMBRAL_POR_DEFECTO_MS;
    const promedio = suma / duraciones.length;

    return {
      nombre,
      muestras: duraciones.length,
      minimoMs: this.redondear(duraciones[0]),
      promedioMs: this.redondear(promedio),
      maximoMs: this.redondear(duraciones[duraciones.length - 1]),
      p95Ms: this.redondear(this.percentil(duraciones, 95)),
      excedeUmbral: this.percentil(duraciones, 95) > umbral,
    };
  }

  /** Resumen de todas las operaciones medidas, de la más lenta a la más rápida. */
  resumirTodo(): ResumenMedicion[] {
    return [...this.mediciones.keys()]
      .map((nombre) => this.resumir(nombre))
      .filter((resumen): resumen is ResumenMedicion => resumen !== null)
      .sort((a, b) => b.p95Ms - a.p95Ms);
  }

  /**
   * Uso de memoria del WebView, cuando el navegador lo expone
   * (`performance.memory`, disponible en Chrome y en el WebView de Android).
   * Es la lectura que permite detectar una fuga sin abrir el Memory Profiler.
   */
  muestrearMemoria(): MuestraMemoria | null {
    const memoria = (
      performance as Performance & {
        memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
      }
    ).memory;

    if (!memoria?.jsHeapSizeLimit) {
      return null;
    }

    const usadoMB = memoria.usedJSHeapSize / (1024 * 1024);
    const limiteMB = memoria.jsHeapSizeLimit / (1024 * 1024);

    return {
      usadoMB: this.redondear(usadoMB),
      limiteMB: this.redondear(limiteMB),
      porcentaje: this.redondear((usadoMB / limiteMB) * 100),
    };
  }

  limpiar(): void {
    this.mediciones.clear();
  }

  private percentil(ordenadas: number[], percentil: number): number {
    if (ordenadas.length === 1) {
      return ordenadas[0];
    }
    const indice = Math.ceil((percentil / 100) * ordenadas.length) - 1;
    return ordenadas[Math.min(Math.max(indice, 0), ordenadas.length - 1)];
  }

  private ahora(): number {
    return typeof performance?.now === 'function' ? performance.now() : Date.now();
  }

  private marcar(nombre: string): void {
    try {
      performance.mark?.(nombre);
    } catch {
      // User Timing no disponible: la medición manual sigue funcionando.
    }
  }

  private medirEntre(nombre: string, inicio: string, fin: string): void {
    try {
      performance.measure?.(nombre, inicio, fin);
    } catch {
      // Ídem.
    }
  }

  private redondear(valor: number): number {
    return Math.round(valor * 100) / 100;
  }
}
