import { Injectable, inject } from '@angular/core';
import { Preferences } from '@capacitor/preferences';

import { AuthService } from '../core/auth.service';
import { CifradoService } from '../core/cifrado.service';
import { RegistroService } from '../core/registro.service';
import { RendimientoService } from '../core/rendimiento.service';
import { EstadoSincronizacion, Tarea } from '../models/tarea.model';

/**
 * Persistencia local de las tareas, cifrada y separada por usuario.
 *
 * Respecto de la Unidad 2 cambian tres cosas:
 *
 *  1. **Una bodega por usuario.** La clave pasa de `tareas` a
 *     `tareas:<idUsuario>`, de modo que varias cuentas pueden convivir en el
 *     mismo dispositivo sin verse las tareas entre sí.
 *  2. **El contenido se guarda cifrado.** Lo que queda en
 *     SharedPreferences (Android), UserDefaults (iOS) o localStorage
 *     (navegador) es un paquete AES-GCM, no JSON legible. Inspeccionar el
 *     almacenamiento del dispositivo con `adb shell run-as` o con las
 *     herramientas del navegador ya no revela títulos, descripciones ni
 *     coordenadas.
 *  3. **Degradación controlada.** Si no hay sesión, no hay clave, y entonces
 *     no se escribe nada: es preferible no guardar a guardar en claro.
 *
 * Se mantiene de la Unidad 2 el patrón "Repository" y `normalizar()`, que
 * descarta registros corruptos y completa los campos nuevos en tareas
 * guardadas por versiones anteriores (migración tolerante).
 */
@Injectable({ providedIn: 'root' })
export class AlmacenamientoService {
  /** Clave de la Unidad 2, sin cifrar. Se migra y se borra al detectarla. */
  private static readonly CLAVE_HEREDADA = 'tareas';
  private static readonly PREFIJO = 'tareas:';

  private readonly auth = inject(AuthService);
  private readonly cifrado = inject(CifradoService);
  private readonly registro = inject(RegistroService);
  private readonly rendimiento = inject(RendimientoService);

  constructor() {
    this.rendimiento.definirUmbral('almacenamiento:cargar', 300);
    this.rendimiento.definirUmbral('almacenamiento:guardar', 300);
  }

  /** Carga y descifra las tareas del usuario con sesión abierta. */
  async cargar(): Promise<Tarea[]> {
    return this.rendimiento.medir('almacenamiento:cargar', async () => {
      const sesion = this.auth.sesionActual();
      const clave = this.auth.claveDeDatos();
      if (!sesion || !clave) {
        this.registro.debug('Almacenamiento', 'Sin sesión activa: no hay nada que cargar');
        return [];
      }

      const heredadas = await this.migrarDesdeVersionAnterior();
      if (heredadas.length) {
        await this.guardar(heredadas);
        return heredadas;
      }

      try {
        const { value } = await Preferences.get({ key: this.claveDe(sesion.id) });
        if (!value) {
          return [];
        }

        const contenedor: unknown = JSON.parse(value);
        if (!this.cifrado.esPaqueteCifrado(contenedor)) {
          this.registro.aviso('Almacenamiento', 'Contenido sin cifrar encontrado; se descarta');
          return [];
        }

        const plano = await this.cifrado.descifrar(contenedor, clave);
        if (plano === null) {
          // AES-GCM falló: o la clave no corresponde o el archivo fue alterado.
          this.registro.error('Almacenamiento', 'No se pudo descifrar la bodega de tareas');
          return [];
        }

        const crudo: unknown = JSON.parse(plano);
        if (!Array.isArray(crudo)) {
          return [];
        }

        return crudo
          .map((registro) => this.normalizar(registro))
          .filter((tarea): tarea is Tarea => tarea !== null);
      } catch (error) {
        this.registro.error('Almacenamiento', 'Lectura fallida; la aplicación arranca vacía', {
          detalle: error instanceof Error ? error.message : String(error),
        });
        return [];
      }
    });
  }

  /** Cifra y guarda las tareas del usuario con sesión abierta. */
  async guardar(tareas: Tarea[]): Promise<void> {
    await this.rendimiento.medir('almacenamiento:guardar', async () => {
      const sesion = this.auth.sesionActual();
      const clave = this.auth.claveDeDatos();
      if (!sesion || !clave) {
        this.registro.aviso('Almacenamiento', 'Sin sesión activa: no se guarda nada');
        return;
      }

      try {
        const paquete = await this.cifrado.cifrar(JSON.stringify(tareas), clave);
        await Preferences.set({
          key: this.claveDe(sesion.id),
          value: JSON.stringify(paquete),
        });
        this.registro.debug('Almacenamiento', 'Bodega cifrada y guardada', {
          tareas: tareas.length,
        });
      } catch (error) {
        this.registro.error('Almacenamiento', 'No se pudo guardar', {
          detalle: error instanceof Error ? error.message : String(error),
        });
      }
    });
  }

  /** Borra la bodega del usuario actual. */
  async limpiar(): Promise<void> {
    const sesion = this.auth.sesionActual();
    if (!sesion) {
      return;
    }
    try {
      await Preferences.remove({ key: this.claveDe(sesion.id) });
    } catch {
      // Nada que limpiar.
    }
  }

  /**
   * Devuelve el contenido tal como está guardado, sin descifrar. Lo usa la
   * auditoría de seguridad para comprobar que en el dispositivo no queda texto
   * legible.
   */
  async leerCrudo(): Promise<string | null> {
    const sesion = this.auth.sesionActual();
    if (!sesion) {
      return null;
    }
    const { value } = await Preferences.get({ key: this.claveDe(sesion.id) });
    return value ?? null;
  }

  /**
   * Si existe la bodega sin cifrar de la Unidad 2, la lee, la devuelve para
   * que se vuelva a guardar cifrada y elimina el original. Se ejecuta una sola
   * vez porque al final borra la clave antigua.
   */
  private async migrarDesdeVersionAnterior(): Promise<Tarea[]> {
    try {
      const { value } = await Preferences.get({ key: AlmacenamientoService.CLAVE_HEREDADA });
      if (!value) {
        return [];
      }

      const crudo: unknown = JSON.parse(value);
      await Preferences.remove({ key: AlmacenamientoService.CLAVE_HEREDADA });

      if (!Array.isArray(crudo)) {
        return [];
      }

      const migradas = crudo
        .map((registro) => this.normalizar(registro))
        .filter((tarea): tarea is Tarea => tarea !== null);

      this.registro.info('Almacenamiento', 'Tareas de la versión anterior migradas a cifrado', {
        tareas: migradas.length,
      });
      return migradas;
    } catch {
      return [];
    }
  }

  private claveDe(idUsuario: string): string {
    return `${AlmacenamientoService.PREFIJO}${idUsuario}`;
  }

  private normalizar(registro: unknown): Tarea | null {
    if (!registro || typeof registro !== 'object') {
      return null;
    }

    const datos = registro as Record<string, unknown>;
    const titulo = typeof datos['titulo'] === 'string' ? datos['titulo'].trim() : '';
    if (!titulo) {
      return null;
    }

    const creadaEn =
      typeof datos['creadaEn'] === 'string' ? datos['creadaEn'] : new Date().toISOString();

    return {
      id: datos['id'] != null ? String(datos['id']) : `${Date.now()}-${Math.random()}`,
      titulo,
      descripcion: typeof datos['descripcion'] === 'string' ? datos['descripcion'] : '',
      completada: datos['completada'] === true,
      creadaEn,
      foto: this.normalizarFoto(datos['foto']),
      ubicacion: this.normalizarUbicacion(datos['ubicacion']),
      idRemoto: typeof datos['idRemoto'] === 'string' ? datos['idRemoto'] : null,
      estadoSync: this.normalizarEstado(datos['estadoSync']),
      actualizadaEn:
        typeof datos['actualizadaEn'] === 'string' ? datos['actualizadaEn'] : creadaEn,
      sincronizadaEn:
        typeof datos['sincronizadaEn'] === 'string' ? datos['sincronizadaEn'] : null,
    };
  }

  private normalizarEstado(valor: unknown): EstadoSincronizacion {
    const estados: EstadoSincronizacion[] = ['local', 'pendiente', 'sincronizada', 'importada'];
    return estados.includes(valor as EstadoSincronizacion)
      ? (valor as EstadoSincronizacion)
      : 'local';
  }

  private normalizarFoto(valor: unknown): Tarea['foto'] {
    if (!valor || typeof valor !== 'object') {
      return null;
    }
    const foto = valor as Record<string, unknown>;
    if (typeof foto['src'] !== 'string' || !foto['src']) {
      return null;
    }
    return {
      src: foto['src'],
      uri: typeof foto['uri'] === 'string' ? foto['uri'] : undefined,
      formato: typeof foto['formato'] === 'string' ? foto['formato'] : 'jpeg',
      capturadaEn:
        typeof foto['capturadaEn'] === 'string' ? foto['capturadaEn'] : new Date().toISOString(),
    };
  }

  private normalizarUbicacion(valor: unknown): Tarea['ubicacion'] {
    if (!valor || typeof valor !== 'object') {
      return null;
    }
    const ubicacion = valor as Record<string, unknown>;
    const latitud = Number(ubicacion['latitud']);
    const longitud = Number(ubicacion['longitud']);
    if (!Number.isFinite(latitud) || !Number.isFinite(longitud)) {
      return null;
    }
    const precision = Number(ubicacion['precisionMetros']);
    return {
      latitud,
      longitud,
      precisionMetros: Number.isFinite(precision) ? precision : 0,
      obtenidaEn:
        typeof ubicacion['obtenidaEn'] === 'string'
          ? ubicacion['obtenidaEn']
          : new Date().toISOString(),
    };
  }
}
