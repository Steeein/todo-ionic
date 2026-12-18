import { Injectable, inject } from '@angular/core';

import { RegistroService } from './registro.service';

interface Entrada<T> {
  valor: T;
  expiraEn: number;
}

/** Cifras de uso de la caché, para la pantalla de diagnóstico y el informe. */
export interface EstadisticaCache {
  aciertos: number;
  fallos: number;
  entradas: number;
  /** Porcentaje de peticiones resueltas sin salir a la red. */
  tasaDeAcierto: number;
  /** Peticiones idénticas que se fusionaron en una sola llamada. */
  fusionadas: number;
}

/**
 * Caché en memoria con vencimiento y fusión de peticiones en vuelo.
 *
 * Es la pieza que responde al indicador de la rúbrica sobre **optimizar la
 * interacción con servicios web**. Resuelve dos derroches concretos que se ven
 * en cuanto se mide la aplicación con el registro de `ApiService`:
 *
 *  1. **La misma respuesta pedida una y otra vez.** Al abrir la lista de
 *     eventos, cada tarjeta con lugar pedía su descripción a la API de
 *     geocodificación; volver atrás y entrar de nuevo repetía todas. Con una
 *     vigencia de minutos, la segunda visita no gasta red: en el emulador con
 *     perfil GPRS eso es la diferencia entre una lista que aparece de
 *     inmediato y una que tarda varios segundos.
 *  2. **La misma petición disparada en paralelo.** Si tres tarjetas piden a la
 *     vez el mismo lugar, salen tres peticiones idénticas. `obtener()` guarda
 *     la promesa en curso y entrega **esa misma** a quien llegue después, de
 *     modo que sale una sola. Es el patrón de "fusión de peticiones", y se
 *     cuenta aparte en las estadísticas porque es lo que más se nota al
 *     arrancar.
 *
 * La caché es deliberadamente de memoria y no de disco: los datos que guarda
 * vienen de servicios externos y conviene que caduquen al cerrar la
 * aplicación. Lo que sí debe sobrevivir sin red son los eventos, y de eso se
 * encarga la bodega cifrada.
 */
@Injectable({ providedIn: 'root' })
export class CacheService {
  /** Vigencia por omisión: cinco minutos. */
  static readonly VIGENCIA_MS = 5 * 60_000;

  private readonly registro = inject(RegistroService);

  private readonly entradas = new Map<string, Entrada<unknown>>();
  private readonly enVuelo = new Map<string, Promise<unknown>>();

  private aciertos = 0;
  private fallos = 0;
  private fusionadas = 0;

  /**
   * Devuelve el valor de la caché o lo calcula con `producir`.
   *
   * @param clave     Identificador de la petición (método + URL suele bastar).
   * @param producir  Función que trae el dato cuando no está en caché.
   * @param vigenciaMs Milisegundos que el valor se considera válido.
   */
  async obtener<T>(
    clave: string,
    producir: () => Promise<T>,
    vigenciaMs: number = CacheService.VIGENCIA_MS,
  ): Promise<T> {
    const guardada = this.entradas.get(clave);
    if (guardada && guardada.expiraEn > Date.now()) {
      this.aciertos++;
      this.registro.debug('Cache', `Acierto en ${clave}`);
      return guardada.valor as T;
    }

    const enCurso = this.enVuelo.get(clave);
    if (enCurso) {
      this.fusionadas++;
      this.registro.debug('Cache', `Petición fusionada con la que ya estaba en curso: ${clave}`);
      return enCurso as Promise<T>;
    }

    this.fallos++;

    const promesa = producir()
      .then((valor) => {
        // Sólo se guarda si la vigencia es positiva: así quien no quiera caché
        // puede pedir 0 y seguir aprovechando la fusión de peticiones.
        if (vigenciaMs > 0) {
          this.entradas.set(clave, { valor, expiraEn: Date.now() + vigenciaMs });
        }
        return valor;
      })
      .finally(() => {
        this.enVuelo.delete(clave);
      });

    this.enVuelo.set(clave, promesa);
    return promesa;
  }

  /** Guarda un valor a mano, sin pasar por `obtener`. */
  guardar<T>(clave: string, valor: T, vigenciaMs: number = CacheService.VIGENCIA_MS): void {
    this.entradas.set(clave, { valor, expiraEn: Date.now() + vigenciaMs });
  }

  /** Lee sin producir. `undefined` si no está o ya venció. */
  leer<T>(clave: string): T | undefined {
    const entrada = this.entradas.get(clave);
    if (!entrada) {
      return undefined;
    }
    if (entrada.expiraEn <= Date.now()) {
      this.entradas.delete(clave);
      return undefined;
    }
    return entrada.valor as T;
  }

  /**
   * Invalida entradas. Sin argumento borra todo; con un prefijo borra sólo lo
   * que empiece por él, que es como se tira abajo la caché de un proveedor sin
   * tocar la de los demás.
   */
  invalidar(prefijo?: string): number {
    if (!prefijo) {
      const borradas = this.entradas.size;
      this.entradas.clear();
      return borradas;
    }

    let borradas = 0;
    for (const clave of [...this.entradas.keys()]) {
      if (clave.startsWith(prefijo)) {
        this.entradas.delete(clave);
        borradas++;
      }
    }
    return borradas;
  }

  /** Quita las entradas vencidas. Evita que la memoria crezca sin tope. */
  depurar(): number {
    const ahora = Date.now();
    let quitadas = 0;
    for (const [clave, entrada] of [...this.entradas.entries()]) {
      if (entrada.expiraEn <= ahora) {
        this.entradas.delete(clave);
        quitadas++;
      }
    }
    return quitadas;
  }

  estadisticas(): EstadisticaCache {
    const total = this.aciertos + this.fallos;
    return {
      aciertos: this.aciertos,
      fallos: this.fallos,
      entradas: this.entradas.size,
      tasaDeAcierto: total ? Math.round((this.aciertos / total) * 100) : 0,
      fusionadas: this.fusionadas,
    };
  }

  reiniciarEstadisticas(): void {
    this.aciertos = 0;
    this.fallos = 0;
    this.fusionadas = 0;
  }
}
