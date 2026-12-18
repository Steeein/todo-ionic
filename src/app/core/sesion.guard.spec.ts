import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { vi } from 'vitest';

import { AuthService } from './auth.service';
import { invitadoGuard, sesionGuard } from './sesion.guard';

/**
 * Pruebas del guardián de rutas.
 *
 * Es una de las piezas más baratas de probar y de las más caras de equivocar:
 * si deja pasar sin sesión, todas las pantallas con datos quedan expuestas.
 */
describe('sesionGuard e invitadoGuard', () => {
  const auth = {
    estaAutenticado: vi.fn<() => boolean>(),
    renovarSesion: vi.fn(),
  };

  const router = {
    createUrlTree: vi.fn((comandos: unknown[], extras?: unknown) => ({
      comandos,
      extras,
    })) as unknown as Router['createUrlTree'],
  };

  const ruta = {} as ActivatedRouteSnapshot;
  const estado = { url: '/home' } as RouterStateSnapshot;

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: Router, useValue: router },
      ],
    });
  });

  describe('sesionGuard', () => {
    it('deja pasar cuando hay sesión y la renueva', () => {
      auth.estaAutenticado.mockReturnValue(true);

      const resultado = TestBed.runInInjectionContext(() => sesionGuard(ruta, estado));

      expect(resultado).toBe(true);
      expect(auth.renovarSesion).toHaveBeenCalled();
    });

    it('redirige al login cuando no hay sesión', () => {
      auth.estaAutenticado.mockReturnValue(false);

      const resultado = TestBed.runInInjectionContext(() => sesionGuard(ruta, estado));

      expect(resultado).not.toBe(true);
      expect(router.createUrlTree).toHaveBeenCalledWith(['/login'], {
        queryParams: { redirigirA: '/home' },
      });
    });

    it('conserva la ruta pedida para volver a ella tras autenticarse', () => {
      auth.estaAutenticado.mockReturnValue(false);
      const destino = { url: '/diagnostico' } as RouterStateSnapshot;

      TestBed.runInInjectionContext(() => sesionGuard(ruta, destino));

      expect(router.createUrlTree).toHaveBeenCalledWith(['/login'], {
        queryParams: { redirigirA: '/diagnostico' },
      });
    });

    it('no renueva la sesión cuando bloquea el acceso', () => {
      auth.estaAutenticado.mockReturnValue(false);

      TestBed.runInInjectionContext(() => sesionGuard(ruta, estado));

      expect(auth.renovarSesion).not.toHaveBeenCalled();
    });
  });

  describe('invitadoGuard', () => {
    it('deja ver el login a quien no tiene sesión', () => {
      auth.estaAutenticado.mockReturnValue(false);

      expect(
        TestBed.runInInjectionContext(() => invitadoGuard(ruta, estado)) as true | UrlTree,
      ).toBe(true);
    });

    it('envía al inicio a quien ya tiene sesión', () => {
      auth.estaAutenticado.mockReturnValue(true);

      const resultado = TestBed.runInInjectionContext(() => invitadoGuard(ruta, estado));

      expect(resultado).not.toBe(true);
      expect(router.createUrlTree).toHaveBeenCalledWith(['/eventos']);
    });
  });
});
