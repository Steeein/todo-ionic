import { Injectable, inject } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { BehaviorSubject, Observable } from 'rxjs';

import { CodigoAuth, ResultadoAuth, SesionUsuario, Usuario } from '../models/usuario.model';
import { CifradoService } from './cifrado.service';
import { RegistroService } from './registro.service';
import { RendimientoService } from './rendimiento.service';

/** Resultado de evaluar una contraseña contra la política de la aplicación. */
export interface EvaluacionContrasena {
  valida: boolean;
  problemas: string[];
}

/**
 * Autenticación de usuarios y custodia de la clave de cifrado.
 *
 * El modelo de amenaza que se asume es el de una aplicación móvil instalada en
 * un dispositivo que puede perderse o quedar en manos de otra persona. Las
 * defensas implementadas y el motivo de cada una:
 *
 *  1. **La contraseña nunca se guarda.** Sólo se guarda el resultado de
 *     PBKDF2-SHA256 con 210.000 iteraciones y salt propio por usuario.
 *  2. **La clave de cifrado de los datos vive sólo en memoria.** Se deriva al
 *     iniciar sesión y se descarta al cerrarla. Como consecuencia, reiniciar
 *     la aplicación obliga a escribir la contraseña otra vez: es una molestia
 *     deliberada, porque implica que las tareas cifradas en el dispositivo no
 *     se pueden descifrar sin ella, ni siquiera con acceso al archivo.
 *  3. **Bloqueo temporal tras intentos fallidos.** Cinco fallos bloquean la
 *     cuenta cinco minutos, lo que hace impracticable probar contraseñas a
 *     mano sobre el dispositivo.
 *  4. **Expiración por inactividad.** La sesión caduca a los 30 minutos y cada
 *     operación válida la renueva.
 *  5. **Mensaje de error único para usuario inexistente y contraseña
 *     incorrecta.** Si fueran distintos, un atacante podría enumerar qué
 *     correos están registrados.
 *  6. **Normalización del correo** (minúsculas y sin espacios) para que
 *     `Ana@x.cl` y `ana@x.cl ` no creen dos cuentas distintas.
 *
 * El servicio está escrito contra una interfaz propia, no contra un SDK. Si el
 * proyecto migrara a Firebase Authentication o Auth0, se reemplazaría la
 * implementación de `registrar`, `iniciarSesion` y `cerrarSesion` sin tocar ni
 * las páginas ni el guardián de rutas.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private static readonly CLAVE_USUARIOS = 'usuarios';
  private static readonly MAXIMO_INTENTOS = 5;
  private static readonly BLOQUEO_MINUTOS = 5;
  private static readonly SESION_MINUTOS = 30;
  private static readonly LONGITUD_MINIMA = 10;
  /** Contraseñas demasiado comunes para aceptarlas, aunque cumplan el formato. */
  private static readonly PROHIBIDAS = [
    'contrasena1',
    'contraseña1',
    'password123',
    'qwerty12345',
    '1234567890',
    'administrador',
  ];

  private readonly cifrado = inject(CifradoService);
  private readonly registro = inject(RegistroService);
  private readonly rendimiento = inject(RendimientoService);

  private readonly _sesion = new BehaviorSubject<SesionUsuario | null>(null);
  /** Clave AES del usuario con sesión abierta. Nunca sale de la memoria. */
  private claveDatos: CryptoKey | null = null;

  readonly sesion$: Observable<SesionUsuario | null> = this._sesion.asObservable();

  constructor() {
    this.rendimiento.definirUmbral('auth:iniciarSesion', 1500);
    this.rendimiento.definirUmbral('auth:registrar', 1500);
  }

  /** Sesión vigente, o `null` si no hay o ya expiró. */
  sesionActual(): SesionUsuario | null {
    const sesion = this._sesion.value;
    if (!sesion) {
      return null;
    }
    if (Date.parse(sesion.expiraEn) <= Date.now()) {
      this.registro.aviso('Auth', 'La sesión expiró por inactividad');
      this.cerrarSesion();
      return null;
    }
    return sesion;
  }

  estaAutenticado(): boolean {
    return this.sesionActual() !== null;
  }

  /** Clave AES del usuario activo, o `null` si no hay sesión. */
  claveDeDatos(): CryptoKey | null {
    return this.sesionActual() ? this.claveDatos : null;
  }

  /** Empuja la expiración hacia adelante. Se llama en cada operación válida. */
  renovarSesion(): void {
    const sesion = this.sesionActual();
    if (sesion) {
      this._sesion.next({ ...sesion, expiraEn: this.calcularExpiracion() });
    }
  }

  /**
   * Política de contraseñas. Devuelve todos los problemas de una vez, no sólo
   * el primero, para que el formulario pueda mostrarlos juntos.
   */
  evaluarContrasena(contrasena: string): EvaluacionContrasena {
    const problemas: string[] = [];
    const valor = contrasena ?? '';

    if (valor.length < AuthService.LONGITUD_MINIMA) {
      problemas.push(`Debe tener al menos ${AuthService.LONGITUD_MINIMA} caracteres.`);
    }
    if (!/[a-záéíóúñ]/.test(valor)) {
      problemas.push('Debe incluir al menos una letra minúscula.');
    }
    if (!/[A-ZÁÉÍÓÚÑ]/.test(valor)) {
      problemas.push('Debe incluir al menos una letra mayúscula.');
    }
    if (!/[0-9]/.test(valor)) {
      problemas.push('Debe incluir al menos un número.');
    }
    if (AuthService.PROHIBIDAS.includes(valor.toLowerCase())) {
      problemas.push('Esta contraseña es demasiado común.');
    }

    return { valida: problemas.length === 0, problemas };
  }

  esCorreoValido(correo: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test((correo ?? '').trim());
  }

  /** Crea una cuenta nueva y deja la sesión iniciada. */
  async registrar(correo: string, contrasena: string, nombre: string): Promise<ResultadoAuth> {
    return this.rendimiento.medir('auth:registrar', async () => {
      if (!this.cifrado.disponible()) {
        return this.fallo('cripto-no-disponible', 'Este dispositivo no permite cifrar los datos.');
      }
      if (!this.esCorreoValido(correo)) {
        return this.fallo('correo-invalido', 'El correo no tiene un formato válido.');
      }

      const evaluacion = this.evaluarContrasena(contrasena);
      if (!evaluacion.valida) {
        return this.fallo('contrasena-debil', evaluacion.problemas.join(' '));
      }

      const normalizado = this.normalizarCorreo(correo);
      const usuarios = await this.cargarUsuarios();

      if (usuarios.some((usuario) => usuario.correo === normalizado)) {
        return this.fallo('correo-en-uso', 'Ya existe una cuenta con ese correo.');
      }

      const usuario: Usuario = {
        id: this.nuevoId(),
        correo: normalizado,
        nombre: (nombre ?? '').trim() || normalizado.split('@')[0],
        contrasena: await this.cifrado.derivarContrasena(contrasena),
        saltDatos: this.cifrado.nuevoSalt(),
        creadoEn: new Date().toISOString(),
        ultimoAccesoEn: null,
        intentosFallidos: 0,
        bloqueadoHasta: null,
      };

      await this.guardarUsuarios([...usuarios, usuario]);
      this.registro.info('Auth', 'Cuenta creada', { usuarioId: usuario.id });

      return this.abrirSesion(usuario, contrasena);
    });
  }

  /** Verifica las credenciales y abre la sesión. */
  async iniciarSesion(correo: string, contrasena: string): Promise<ResultadoAuth> {
    return this.rendimiento.medir('auth:iniciarSesion', async () => {
      if (!this.cifrado.disponible()) {
        return this.fallo('cripto-no-disponible', 'Este dispositivo no permite cifrar los datos.');
      }

      const normalizado = this.normalizarCorreo(correo);
      const usuarios = await this.cargarUsuarios();
      const usuario = usuarios.find((candidato) => candidato.correo === normalizado);

      if (!usuario) {
        // Se deriva igual una contraseña falsa para que el tiempo de respuesta
        // no revele si el correo existe.
        await this.cifrado.derivarContrasena(contrasena);
        this.registro.aviso('Auth', 'Intento de acceso con correo no registrado');
        return this.fallo('credenciales-invalidas', 'Correo o contraseña incorrectos.');
      }

      const bloqueo = this.minutosDeBloqueoRestantes(usuario);
      if (bloqueo > 0) {
        this.registro.aviso('Auth', 'Acceso rechazado: cuenta bloqueada', {
          usuarioId: usuario.id,
          minutosRestantes: bloqueo,
        });
        return this.fallo(
          'cuenta-bloqueada',
          `Demasiados intentos fallidos. Vuelve a intentarlo en ${bloqueo} minuto(s).`,
        );
      }

      const correcta = await this.cifrado.verificarContrasena(contrasena, usuario.contrasena);
      if (!correcta) {
        await this.anotarFallo(usuario, usuarios);
        return this.fallo('credenciales-invalidas', 'Correo o contraseña incorrectos.');
      }

      usuario.intentosFallidos = 0;
      usuario.bloqueadoHasta = null;
      usuario.ultimoAccesoEn = new Date().toISOString();
      await this.guardarUsuarios(usuarios);

      this.registro.info('Auth', 'Sesión iniciada', { usuarioId: usuario.id });
      return this.abrirSesion(usuario, contrasena);
    });
  }

  /** Cierra la sesión y descarta la clave de cifrado de la memoria. */
  cerrarSesion(): void {
    const sesion = this._sesion.value;
    this.claveDatos = null;
    this._sesion.next(null);
    if (sesion) {
      this.registro.info('Auth', 'Sesión cerrada', { usuarioId: sesion.id });
    }
  }

  /**
   * Comprueba, de verdad y en caliente, que el bloqueo por intentos fallidos
   * actúa. Es la prueba de penetración que ejecuta la auditoría.
   *
   * Crea una cuenta desechable, la ataca hasta que el mecanismo responde, la
   * borra y deja la sesión del usuario real exactamente como estaba. Ese
   * cuidado no es cosmético: sin él, auditar expulsaría al usuario y dejaría
   * sin clave de cifrado al resto de los controles, que pasarían a informar
   * "no aplicable" y darían una falsa tranquilidad.
   */
  async probarDefensaFuerzaBruta(): Promise<{ bloqueado: boolean; intentos: number }> {
    const sesionPrevia = this._sesion.value;
    const clavePrevia = this.claveDatos;

    const correo = `auditoria-${Date.now()}-${Math.random().toString(36).slice(2)}@auditoria.local`;
    const contrasena = 'AuditoriaSegura2026';

    let bloqueado = false;
    let intentos = 0;

    try {
      const alta = await this.registrar(correo, contrasena, 'Auditoría');
      if (!alta.ok) {
        return { bloqueado: false, intentos: 0 };
      }

      for (let i = 0; i <= AuthService.MAXIMO_INTENTOS; i++) {
        intentos++;
        const resultado = await this.iniciarSesion(correo, 'ContrasenaIncorrecta1');
        if (resultado.codigo === 'cuenta-bloqueada') {
          bloqueado = true;
          break;
        }
      }
    } finally {
      const usuarios = await this.cargarUsuarios();
      await this.guardarUsuarios(usuarios.filter((usuario) => usuario.correo !== correo));

      this.claveDatos = clavePrevia;
      this._sesion.next(sesionPrevia);
    }

    return { bloqueado, intentos };
  }

  /** Cuántos usuarios hay registrados. Lo usa la pantalla de diagnóstico. */
  async contarUsuarios(): Promise<number> {
    return (await this.cargarUsuarios()).length;
  }

  /**
   * Lee los usuarios en crudo. Existe para que la auditoría de seguridad pueda
   * comprobar que ningún registro guarda la contraseña en texto plano.
   */
  async leerRegistroCrudo(): Promise<string | null> {
    const { value } = await Preferences.get({ key: AuthService.CLAVE_USUARIOS });
    return value ?? null;
  }

  private async abrirSesion(usuario: Usuario, contrasena: string): Promise<ResultadoAuth> {
    this.claveDatos = await this.cifrado.derivarClaveDeDatos(contrasena, usuario.saltDatos);

    const sesion: SesionUsuario = {
      id: usuario.id,
      correo: usuario.correo,
      nombre: usuario.nombre,
      iniciadaEn: new Date().toISOString(),
      expiraEn: this.calcularExpiracion(),
    };
    this._sesion.next(sesion);

    return { ok: true, codigo: 'ok', mensaje: `Bienvenido, ${usuario.nombre}.`, sesion };
  }

  private async anotarFallo(usuario: Usuario, usuarios: Usuario[]): Promise<void> {
    usuario.intentosFallidos += 1;

    if (usuario.intentosFallidos >= AuthService.MAXIMO_INTENTOS) {
      usuario.bloqueadoHasta = new Date(
        Date.now() + AuthService.BLOQUEO_MINUTOS * 60_000,
      ).toISOString();
      this.registro.aviso('Auth', 'Cuenta bloqueada por intentos fallidos', {
        usuarioId: usuario.id,
        intentos: usuario.intentosFallidos,
      });
    } else {
      this.registro.aviso('Auth', 'Contraseña incorrecta', {
        usuarioId: usuario.id,
        intentos: usuario.intentosFallidos,
      });
    }

    await this.guardarUsuarios(usuarios);
  }

  private minutosDeBloqueoRestantes(usuario: Usuario): number {
    if (!usuario.bloqueadoHasta) {
      return 0;
    }
    const restante = Date.parse(usuario.bloqueadoHasta) - Date.now();
    return restante > 0 ? Math.ceil(restante / 60_000) : 0;
  }

  private async cargarUsuarios(): Promise<Usuario[]> {
    try {
      const { value } = await Preferences.get({ key: AuthService.CLAVE_USUARIOS });
      if (!value) {
        return [];
      }
      const crudo: unknown = JSON.parse(value);
      return Array.isArray(crudo) ? (crudo as Usuario[]) : [];
    } catch {
      this.registro.error('Auth', 'El archivo de usuarios está corrupto; se ignora');
      return [];
    }
  }

  private async guardarUsuarios(usuarios: Usuario[]): Promise<void> {
    await Preferences.set({
      key: AuthService.CLAVE_USUARIOS,
      value: JSON.stringify(usuarios),
    });
  }

  private calcularExpiracion(): string {
    return new Date(Date.now() + AuthService.SESION_MINUTOS * 60_000).toISOString();
  }

  private normalizarCorreo(correo: string): string {
    return (correo ?? '').trim().toLowerCase();
  }

  private nuevoId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  }

  private fallo(codigo: CodigoAuth, mensaje: string): ResultadoAuth {
    return { ok: false, codigo, mensaje };
  }
}
