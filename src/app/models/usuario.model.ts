import { ContrasenaDerivada } from '../core/cifrado.service';

/**
 * Usuario tal como queda guardado en el dispositivo.
 *
 * El campo `contrasena` nunca contiene la contraseña: guarda el resultado de
 * PBKDF2 junto con su salt e iteraciones. `saltDatos` es un salt
 * independiente, usado sólo para derivar la clave AES con la que se cifran las
 * tareas de este usuario.
 */
export interface Usuario {
  id: string;
  correo: string;
  nombre: string;
  contrasena: ContrasenaDerivada;
  saltDatos: string;
  creadoEn: string;
  ultimoAccesoEn: string | null;
  intentosFallidos: number;
  bloqueadoHasta: string | null;
}

/** Datos públicos del usuario con la sesión abierta. */
export interface SesionUsuario {
  id: string;
  correo: string;
  nombre: string;
  iniciadaEn: string;
  expiraEn: string;
}

export type CodigoAuth =
  | 'ok'
  | 'correo-invalido'
  | 'contrasena-debil'
  | 'correo-en-uso'
  | 'credenciales-invalidas'
  | 'cuenta-bloqueada'
  | 'sesion-expirada'
  | 'cripto-no-disponible'
  | 'error';

export interface ResultadoAuth {
  ok: boolean;
  codigo: CodigoAuth;
  mensaje: string;
  sesion?: SesionUsuario;
}
