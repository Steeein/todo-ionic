import { Injectable, inject } from '@angular/core';
import { Preferences } from '@capacitor/preferences';

import { AuthService } from './auth.service';
import { CifradoService } from './cifrado.service';
import { RegistroService } from './registro.service';

/**
 * Bodega cifrada de propósito general, separada por usuario.
 *
 * La Unidad 3 dejó `AlmacenamientoService` cifrando las tareas con AES-GCM y
 * una clave derivada de la contraseña del usuario. El examen añade tres
 * colecciones más que merecen exactamente el mismo trato —eventos,
 * preferencias de notificación y credenciales de calendario— y copiar aquel
 * servicio tres veces habría significado copiar también sus errores.
 *
 * Así que la parte repetible se extrae aquí: **"toma un objeto, ciérralo con
 * la clave del usuario con la sesión abierta y guárdalo bajo una clave que
 * lleve su identificador"**. Lo que no se extrae es la validación del
 * contenido, porque eso sí es propio de cada colección; cada repositorio pasa
 * su propia función `normalizar`.
 *
 * Las tres reglas que hereda de la Unidad 3 y que no se negocian:
 *
 *  1. **Sin sesión no se escribe.** Es preferible perder un dato a escribirlo
 *     en claro en el dispositivo.
 *  2. **Si el descifrado falla, se devuelve vacío y se registra el error.** Un
 *     AES-GCM que no valida significa clave equivocada o contenido alterado:
 *     en ninguno de los dos casos conviene seguir adelante con esos bytes.
 *  3. **Lo guardado se valida al leer.** Una versión anterior de la
 *     aplicación, o una escritura a medias, pueden haber dejado registros sin
 *     los campos nuevos; se descartan o se completan, nunca se confía en ellos.
 */
@Injectable({ providedIn: 'root' })
export class BodegaService {
  private readonly auth = inject(AuthService);
  private readonly cifrado = inject(CifradoService);
  private readonly registro = inject(RegistroService);

  /**
   * Lee una colección y la devuelve normalizada.
   *
   * @param espacio    Nombre de la colección, por ejemplo `eventos`.
   * @param normalizar Convierte un registro crudo en el modelo, o `null` si
   *                   está corrupto y debe descartarse.
   */
  async leerLista<T>(espacio: string, normalizar: (crudo: unknown) => T | null): Promise<T[]> {
    const plano = await this.leerTexto(espacio);
    if (plano === null) {
      return [];
    }

    try {
      const crudo: unknown = JSON.parse(plano);
      if (!Array.isArray(crudo)) {
        this.registro.aviso('Bodega', `El espacio "${espacio}" no contiene una lista`);
        return [];
      }
      return crudo
        .map((registro) => normalizar(registro))
        .filter((registro): registro is T => registro !== null);
    } catch {
      this.registro.error('Bodega', `Contenido ilegible en "${espacio}"`);
      return [];
    }
  }

  /**
   * Lee un objeto único (no una lista) y lo combina con los valores por
   * omisión. Es lo que usan las preferencias: si el usuario guardó la
   * configuración con una versión anterior de la aplicación, los ajustes
   * nuevos aparecen con su valor inicial en lugar de quedar `undefined`.
   */
  async leerObjeto<T extends object>(espacio: string, porOmision: T): Promise<T> {
    const plano = await this.leerTexto(espacio);
    if (plano === null) {
      return { ...porOmision };
    }

    try {
      const crudo: unknown = JSON.parse(plano);
      if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) {
        return { ...porOmision };
      }
      return { ...porOmision, ...(crudo as Partial<T>) };
    } catch {
      this.registro.error('Bodega', `Contenido ilegible en "${espacio}"`);
      return { ...porOmision };
    }
  }

  /** Cifra y guarda cualquier valor serializable. */
  async escribir(espacio: string, valor: unknown): Promise<boolean> {
    const sesion = this.auth.sesionActual();
    const clave = this.auth.claveDeDatos();
    if (!sesion || !clave) {
      this.registro.aviso('Bodega', `Sin sesión activa: no se escribe "${espacio}"`);
      return false;
    }

    try {
      const paquete = await this.cifrado.cifrar(JSON.stringify(valor), clave);
      await Preferences.set({ key: this.claveDe(espacio, sesion.id), value: JSON.stringify(paquete) });
      this.registro.debug('Bodega', `Espacio "${espacio}" guardado cifrado`);
      return true;
    } catch (error) {
      this.registro.error('Bodega', `No se pudo guardar "${espacio}"`, {
        detalle: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  /** Borra una colección del usuario con la sesión abierta. */
  async borrar(espacio: string): Promise<void> {
    const sesion = this.auth.sesionActual();
    if (!sesion) {
      return;
    }
    try {
      await Preferences.remove({ key: this.claveDe(espacio, sesion.id) });
    } catch {
      // No hay nada que borrar; no es un error que deba interrumpir al usuario.
    }
  }

  /**
   * Devuelve el contenido tal como quedó en el dispositivo, sin descifrar.
   * Lo usa la auditoría de seguridad para comprobar que ahí no hay texto
   * legible.
   */
  async leerCrudo(espacio: string): Promise<string | null> {
    const sesion = this.auth.sesionActual();
    if (!sesion) {
      return null;
    }
    const { value } = await Preferences.get({ key: this.claveDe(espacio, sesion.id) });
    return value ?? null;
  }

  /** Descifra el espacio y devuelve el texto plano, o `null` si no hay nada legible. */
  private async leerTexto(espacio: string): Promise<string | null> {
    const sesion = this.auth.sesionActual();
    const clave = this.auth.claveDeDatos();
    if (!sesion || !clave) {
      this.registro.debug('Bodega', `Sin sesión activa: "${espacio}" se lee vacío`);
      return null;
    }

    try {
      const { value } = await Preferences.get({ key: this.claveDe(espacio, sesion.id) });
      if (!value) {
        return null;
      }

      const contenedor: unknown = JSON.parse(value);
      if (!this.cifrado.esPaqueteCifrado(contenedor)) {
        this.registro.aviso('Bodega', `Contenido sin cifrar en "${espacio}"; se descarta`);
        return null;
      }

      const plano = await this.cifrado.descifrar(contenedor, clave);
      if (plano === null) {
        this.registro.error('Bodega', `No se pudo descifrar "${espacio}"`);
        return null;
      }
      return plano;
    } catch (error) {
      this.registro.error('Bodega', `Lectura fallida de "${espacio}"`, {
        detalle: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  private claveDe(espacio: string, idUsuario: string): string {
    return `${espacio}:${idUsuario}`;
  }
}
