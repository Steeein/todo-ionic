import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';

export type NivelRegistro = 'debug' | 'info' | 'aviso' | 'error';

export interface EntradaRegistro {
  secuencia: number;
  momento: string;
  nivel: NivelRegistro;
  origen: string;
  mensaje: string;
  datos?: Record<string, unknown>;
}

/** Orden de severidad, usado para filtrar por nivel mínimo. */
const SEVERIDAD: Record<NivelRegistro, number> = {
  debug: 10,
  info: 20,
  aviso: 30,
  error: 40,
};

/**
 * Registro estructurado de la aplicación: la base de la depuración sobre
 * emulador.
 *
 * Por qué existe en vez de llamar a `console.log` suelto:
 *
 *  - **Un prefijo único y estable.** Cada línea sale como `[MisTareas]`, de
 *    modo que en Logcat basta con `adb logcat | findstr MisTareas` y en Chrome
 *    DevTools con filtrar por esa cadena para aislar los mensajes de la
 *    aplicación del ruido del sistema y del WebView.
 *  - **Búfer circular en memoria.** Las últimas 300 entradas quedan
 *    disponibles para mostrarlas dentro de la propia aplicación y para
 *    exportarlas. Esto permite diagnosticar en un emulador o dispositivo donde
 *    no hay un depurador conectado, que es el caso de las pruebas de campo.
 *  - **Nivel mínimo configurable.** En compilación de producción el nivel sube
 *    a `aviso`, con lo que los mensajes de depuración dejan de emitirse y no
 *    se filtra información interna en la consola del usuario final.
 *  - **Captura de errores no controlados.** `window.onerror` y
 *    `unhandledrejection` se enganchan al registro, de modo que una excepción
 *    que nadie atrapó deja rastro en vez de perderse.
 *
 * El servicio nunca registra contraseñas ni contenido cifrado: `sanear()`
 * reemplaza por `***` cualquier campo cuyo nombre sugiera un secreto.
 */
@Injectable({ providedIn: 'root' })
export class RegistroService {
  /** Prefijo con el que se filtra en Logcat y en Chrome DevTools. */
  static readonly ETIQUETA = '[MisTareas]';
  private static readonly MAXIMO_ENTRADAS = 300;
  private static readonly CAMPOS_SENSIBLES =
    /contrasena|contraseña|password|clave|token|secreto|hash|salt|iv|datos/i;

  private readonly _entradas = new BehaviorSubject<EntradaRegistro[]>([]);
  private secuencia = 0;
  private nivelMinimo: NivelRegistro = 'debug';
  private enganchado = false;

  readonly entradas$: Observable<EntradaRegistro[]> = this._entradas.asObservable();

  /** Sube o baja el umbral. En producción se llama con `'aviso'`. */
  configurarNivel(nivel: NivelRegistro): void {
    this.nivelMinimo = nivel;
  }

  nivelActual(): NivelRegistro {
    return this.nivelMinimo;
  }

  debug(origen: string, mensaje: string, datos?: Record<string, unknown>): void {
    this.escribir('debug', origen, mensaje, datos);
  }

  info(origen: string, mensaje: string, datos?: Record<string, unknown>): void {
    this.escribir('info', origen, mensaje, datos);
  }

  aviso(origen: string, mensaje: string, datos?: Record<string, unknown>): void {
    this.escribir('aviso', origen, mensaje, datos);
  }

  error(origen: string, mensaje: string, datos?: Record<string, unknown>): void {
    this.escribir('error', origen, mensaje, datos);
  }

  listar(): EntradaRegistro[] {
    return this._entradas.value;
  }

  /** Entradas de un nivel o superior, para la pantalla de diagnóstico. */
  filtrar(nivelMinimo: NivelRegistro): EntradaRegistro[] {
    return this._entradas.value.filter(
      (entrada) => SEVERIDAD[entrada.nivel] >= SEVERIDAD[nivelMinimo],
    );
  }

  contarPorNivel(): Record<NivelRegistro, number> {
    const conteo: Record<NivelRegistro, number> = { debug: 0, info: 0, aviso: 0, error: 0 };
    for (const entrada of this._entradas.value) {
      conteo[entrada.nivel]++;
    }
    return conteo;
  }

  limpiar(): void {
    this._entradas.next([]);
  }

  /** Vuelca el búfer como texto plano, para pegarlo en un informe o guardarlo. */
  exportar(): string {
    return this._entradas.value
      .map((entrada) => {
        const datos = entrada.datos ? ` ${JSON.stringify(entrada.datos)}` : '';
        return `${entrada.momento} ${entrada.nivel.toUpperCase().padEnd(5)} ${entrada.origen}: ${entrada.mensaje}${datos}`;
      })
      .join('\n');
  }

  /**
   * Engancha los errores que nadie atrapó. Es idempotente: llamarlo dos veces
   * no duplica los manejadores.
   */
  capturarErroresGlobales(ventana: Window = window): void {
    if (this.enganchado || typeof ventana?.addEventListener !== 'function') {
      return;
    }
    this.enganchado = true;

    ventana.addEventListener('error', (evento: ErrorEvent) => {
      this.error('ErrorGlobal', evento.message || 'Error sin mensaje', {
        archivo: evento.filename,
        linea: evento.lineno,
        columna: evento.colno,
      });
    });

    ventana.addEventListener('unhandledrejection', (evento: PromiseRejectionEvent) => {
      const motivo = evento.reason;
      this.error('PromesaRechazada', motivo instanceof Error ? motivo.message : String(motivo), {
        tipo: motivo instanceof Error ? motivo.name : typeof motivo,
      });
    });
  }

  private escribir(
    nivel: NivelRegistro,
    origen: string,
    mensaje: string,
    datos?: Record<string, unknown>,
  ): void {
    if (SEVERIDAD[nivel] < SEVERIDAD[this.nivelMinimo]) {
      return;
    }

    const entrada: EntradaRegistro = {
      secuencia: ++this.secuencia,
      momento: new Date().toISOString(),
      nivel,
      origen,
      mensaje,
      datos: datos ? this.sanear(datos) : undefined,
    };

    const siguientes = [...this._entradas.value, entrada];
    if (siguientes.length > RegistroService.MAXIMO_ENTRADAS) {
      siguientes.splice(0, siguientes.length - RegistroService.MAXIMO_ENTRADAS);
    }
    this._entradas.next(siguientes);

    this.emitirAConsola(entrada);
  }

  /**
   * Envía la entrada a la consola del WebView. Capacitor reenvía la consola al
   * log nativo, de modo que esta misma línea aparece en Logcat.
   */
  private emitirAConsola(entrada: EntradaRegistro): void {
    const linea = `${RegistroService.ETIQUETA} ${entrada.origen}: ${entrada.mensaje}`;
    const extra = entrada.datos ?? '';

    switch (entrada.nivel) {
      case 'error':
        console.error(linea, extra);
        break;
      case 'aviso':
        console.warn(linea, extra);
        break;
      case 'info':
        console.info(linea, extra);
        break;
      default:
        console.debug(linea, extra);
    }
  }

  /** Oculta el valor de cualquier campo cuyo nombre sugiera un secreto. */
  private sanear(datos: Record<string, unknown>): Record<string, unknown> {
    const limpio: Record<string, unknown> = {};
    for (const [clave, valor] of Object.entries(datos)) {
      limpio[clave] = RegistroService.CAMPOS_SENSIBLES.test(clave) ? '***' : valor;
    }
    return limpio;
  }
}
