import { Injectable } from '@angular/core';

/** Contraseña ya convertida en un registro que se puede guardar sin riesgo. */
export interface ContrasenaDerivada {
  algoritmo: 'PBKDF2-SHA256';
  iteraciones: number;
  salt: string;
  hash: string;
}

/** Texto cifrado junto con el vector de inicialización usado. */
export interface PaqueteCifrado {
  algoritmo: 'AES-GCM-256';
  iv: string;
  datos: string;
}

/**
 * Primitivas criptográficas de la aplicación, construidas sobre Web Crypto
 * (`crypto.subtle`), que es la implementación nativa del sistema operativo
 * expuesta al WebView. No se usa ninguna librería de terceros: menos
 * dependencias significa menos superficie de ataque y ninguna clave viajando
 * por código JavaScript interpretado.
 *
 * Decisiones de diseño y su justificación:
 *
 *  - **Contraseñas con PBKDF2-SHA256 y 210.000 iteraciones.** Es el mínimo que
 *    recomienda la hoja de referencia de almacenamiento de contraseñas de
 *    OWASP para PBKDF2-HMAC-SHA256. El costo de derivación hace inviable el
 *    ataque por fuerza bruta sobre el archivo de usuarios si alguien obtiene
 *    acceso físico al dispositivo.
 *  - **Salt aleatorio de 16 bytes por usuario.** Impide usar tablas
 *    precalculadas (rainbow tables) y hace que dos usuarios con la misma
 *    contraseña produzcan hashes distintos.
 *  - **Comparación en tiempo constante.** `sonIguales()` recorre siempre los
 *    dos arreglos completos, de modo que el tiempo de respuesta no filtra
 *    cuántos bytes del hash coincidían (ataque de canal lateral por tiempo).
 *  - **Datos con AES-GCM de 256 bits.** GCM es un modo autenticado: si el
 *    contenido cifrado se altera, el descifrado falla en vez de devolver
 *    basura. El IV es aleatorio de 12 bytes y nunca se reutiliza.
 *  - **La clave de cifrado nunca se guarda.** Se deriva de la contraseña en
 *    cada inicio de sesión y vive sólo en memoria mientras la sesión está
 *    abierta.
 */
@Injectable({ providedIn: 'root' })
export class CifradoService {
  /** Iteraciones de PBKDF2. Valor recomendado por OWASP para SHA-256. */
  static readonly ITERACIONES = 210_000;
  private static readonly BYTES_SALT = 16;
  private static readonly BYTES_IV = 12;

  /** `true` si la plataforma expone Web Crypto con `subtle`. */
  disponible(): boolean {
    return typeof crypto !== 'undefined' && !!crypto.subtle && !!crypto.getRandomValues;
  }

  /** Convierte una contraseña en un registro almacenable (nunca el texto plano). */
  async derivarContrasena(contrasena: string, saltExistente?: string): Promise<ContrasenaDerivada> {
    const salt = saltExistente
      ? this.desdeBase64(saltExistente)
      : crypto.getRandomValues(new Uint8Array(CifradoService.BYTES_SALT));

    const bits = await this.derivarBits(contrasena, salt, 256);

    return {
      algoritmo: 'PBKDF2-SHA256',
      iteraciones: CifradoService.ITERACIONES,
      salt: this.aBase64(salt),
      hash: this.aBase64(new Uint8Array(bits)),
    };
  }

  /**
   * Verifica una contraseña contra su registro derivado.
   * La comparación es de tiempo constante.
   */
  async verificarContrasena(contrasena: string, registro: ContrasenaDerivada): Promise<boolean> {
    const candidato = await this.derivarContrasena(contrasena, registro.salt);
    return this.sonIguales(this.desdeBase64(candidato.hash), this.desdeBase64(registro.hash));
  }

  /**
   * Deriva la clave AES-GCM con la que se cifran los datos del usuario.
   * Usa un salt distinto al de la contraseña para que el hash almacenado no
   * permita reconstruir la clave de cifrado.
   */
  async derivarClaveDeDatos(contrasena: string, salt: string): Promise<CryptoKey> {
    const bits = await this.derivarBits(contrasena, this.desdeBase64(salt), 256);
    return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ]);
  }

  /** Genera un salt nuevo en base64, listo para guardar. */
  nuevoSalt(): string {
    return this.aBase64(crypto.getRandomValues(new Uint8Array(CifradoService.BYTES_SALT)));
  }

  /** Cifra un texto con AES-GCM. Cada llamada usa un IV aleatorio distinto. */
  async cifrar(texto: string, clave: CryptoKey): Promise<PaqueteCifrado> {
    const iv = crypto.getRandomValues(new Uint8Array(CifradoService.BYTES_IV));
    const cifrado = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      clave,
      new TextEncoder().encode(texto),
    );

    return {
      algoritmo: 'AES-GCM-256',
      iv: this.aBase64(iv),
      datos: this.aBase64(new Uint8Array(cifrado)),
    };
  }

  /**
   * Descifra un paquete. Devuelve `null` si la clave no corresponde o si el
   * contenido fue alterado: AES-GCM detecta la manipulación por la etiqueta de
   * autenticación y lanza, no devuelve datos corruptos.
   */
  async descifrar(paquete: PaqueteCifrado, clave: CryptoKey): Promise<string | null> {
    try {
      const plano = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: this.desdeBase64(paquete.iv) },
        clave,
        this.desdeBase64(paquete.datos),
      );
      return new TextDecoder().decode(plano);
    } catch {
      return null;
    }
  }

  /** `true` si el valor tiene la forma de un paquete cifrado por este servicio. */
  esPaqueteCifrado(valor: unknown): valor is PaqueteCifrado {
    if (!valor || typeof valor !== 'object') {
      return false;
    }
    const paquete = valor as Record<string, unknown>;
    return (
      paquete['algoritmo'] === 'AES-GCM-256' &&
      typeof paquete['iv'] === 'string' &&
      typeof paquete['datos'] === 'string'
    );
  }

  private async derivarBits(
    contrasena: string,
    salt: Uint8Array<ArrayBuffer>,
    longitudBits: number,
  ): Promise<ArrayBuffer> {
    const material = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(contrasena),
      'PBKDF2',
      false,
      ['deriveBits'],
    );

    return crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt,
        iterations: CifradoService.ITERACIONES,
        hash: 'SHA-256',
      },
      material,
      longitudBits,
    );
  }

  /**
   * Comparación en tiempo constante: recorre siempre los dos arreglos
   * completos y acumula las diferencias con OR, sin cortar al primer byte
   * distinto.
   */
  private sonIguales(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) {
      return false;
    }
    let diferencia = 0;
    for (let i = 0; i < a.length; i++) {
      diferencia |= a[i] ^ b[i];
    }
    return diferencia === 0;
  }

  private aBase64(bytes: Uint8Array): string {
    let binario = '';
    for (const byte of bytes) {
      binario += String.fromCharCode(byte);
    }
    return btoa(binario);
  }

  private desdeBase64(texto: string): Uint8Array<ArrayBuffer> {
    const binario = atob(texto);
    const bytes = new Uint8Array(new ArrayBuffer(binario.length));
    for (let i = 0; i < binario.length; i++) {
      bytes[i] = binario.charCodeAt(i);
    }
    return bytes;
  }
}
