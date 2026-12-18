import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';

import { AuthService } from './auth.service';
import { RegistroService } from './registro.service';

/**
 * Guardián de rutas: ninguna pantalla con datos del usuario se puede abrir sin
 * sesión vigente.
 *
 * Importa que la comprobación esté aquí y no en cada página: una ruta nueva
 * que se olvide de validar es precisamente el tipo de hueco que encuentra una
 * prueba de penetración. Al declararlo en la tabla de rutas, la protección es
 * la opción por omisión y saltársela exige escribirlo explícitamente.
 *
 * Cuando rechaza, redirige a `/login` guardando la ruta pedida en
 * `redirigirA`, de modo que tras autenticarse el usuario llega a donde quería
 * ir y no a una pantalla genérica.
 */
export const sesionGuard: CanActivateFn = (_ruta, estado): true | UrlTree => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const registro = inject(RegistroService);

  if (auth.estaAutenticado()) {
    auth.renovarSesion();
    return true;
  }

  registro.aviso('Guardia', 'Acceso bloqueado a una ruta protegida', { ruta: estado.url });
  return router.createUrlTree(['/login'], { queryParams: { redirigirA: estado.url } });
};

/**
 * Inverso del anterior: evita que alguien con sesión abierta vuelva a la
 * pantalla de inicio de sesión por el botón atrás.
 */
export const invitadoGuard: CanActivateFn = (): true | UrlTree => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return auth.estaAutenticado() ? router.createUrlTree(['/eventos']) : true;
};
