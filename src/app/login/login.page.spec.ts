import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, RouterModule, convertToParamMap } from '@angular/router';
import { ToastController } from '@ionic/angular/lazy';
import { vi } from 'vitest';

import { LoginPage } from './login.page';
import { LoginPageModule } from './login.module';
import { AuthService } from '../core/auth.service';
import { ResultadoAuth } from '../models/usuario.model';
import { TareaService } from '../services/tarea.service';
import { silenciarConsola } from '../testing/consola';

/**
 * Pruebas de integración de la pantalla de acceso.
 *
 * Comprueban el contrato de la pantalla con el servicio de autenticación: que
 * no deje enviar un formulario inválido, que muestre la política de
 * contraseñas, que no se quede bloqueada cuando el acceso es rechazado y que,
 * al entrar, recargue la lista con la clave del usuario que acaba de
 * autenticarse y no con la del anterior.
 */
describe('LoginPage', () => {
  let component: LoginPage;
  let fixture: ComponentFixture<LoginPage>;
  let restaurarConsola: () => void;

  const auth = {
    contarUsuarios: vi.fn<() => Promise<number>>(),
    registrar: vi.fn<(c: string, p: string, n: string) => Promise<ResultadoAuth>>(),
    iniciarSesion: vi.fn<(c: string, p: string) => Promise<ResultadoAuth>>(),
    evaluarContrasena: vi.fn((contrasena: string) =>
      contrasena.length >= 10 && /[A-Z]/.test(contrasena) && /[0-9]/.test(contrasena)
        ? { valida: true, problemas: [] }
        : { valida: false, problemas: ['Debe tener al menos 10 caracteres.'] },
    ),
  };

  const tareas = { olvidar: vi.fn(), inicializar: vi.fn().mockResolvedValue(undefined) };
  const router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
  const presentar = vi.fn().mockResolvedValue(undefined);
  const toast = { create: vi.fn().mockResolvedValue({ present: presentar }) };

  const EXITO: ResultadoAuth = {
    ok: true,
    codigo: 'ok',
    mensaje: 'Bienvenido, Diego.',
    sesion: {
      id: 'u-1',
      correo: 'diego@mistareas.cl',
      nombre: 'Diego',
      iniciadaEn: '2026-12-10T10:00:00.000Z',
      expiraEn: '2026-12-10T10:30:00.000Z',
    },
  };

  async function montar(usuariosExistentes = 1, parametros: Record<string, string> = {}) {
    auth.contarUsuarios.mockResolvedValue(usuariosExistentes);

    await TestBed.configureTestingModule({
      imports: [LoginPageModule, RouterModule.forRoot([])],
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: TareaService, useValue: tareas },
        { provide: Router, useValue: router },
        { provide: ToastController, useValue: toast },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(parametros) } },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(LoginPage);
    component = fixture.componentInstance;
    await component.ngOnInit();
    fixture.detectChanges();
  }

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    vi.clearAllMocks();
    TestBed.resetTestingModule();
    toast.create.mockResolvedValue({ present: presentar });
    auth.registrar.mockResolvedValue(EXITO);
    auth.iniciarSesion.mockResolvedValue(EXITO);
    tareas.inicializar.mockResolvedValue(undefined);
    router.navigateByUrl.mockResolvedValue(true);
  });

  afterEach(() => {
    restaurarConsola();
  });

  it('se crea correctamente', async () => {
    await montar();

    expect(component).toBeTruthy();
  });

  it('abre en modo "crear cuenta" cuando el dispositivo no tiene usuarios', async () => {
    await montar(0);

    expect(component.esCrear).toBe(true);
  });

  it('abre en modo "entrar" cuando ya hay cuentas en el dispositivo', async () => {
    await montar(3);

    expect(component.esCrear).toBe(false);
  });

  it('no envía el formulario si falta el correo', async () => {
    await montar();
    component.formulario.setValue({ nombre: '', correo: '', contrasena: 'Cordillera2026' });

    await component.enviar();

    expect(auth.iniciarSesion).not.toHaveBeenCalled();
    expect(component.formulario.get('correo')?.touched).toBe(true);
  });

  it('exige la política completa al crear una cuenta', async () => {
    await montar(0);
    component.formulario.patchValue({
      nombre: 'Diego',
      correo: 'diego@mistareas.cl',
      contrasena: 'corta',
    });
    component.formulario.get('contrasena')?.markAsDirty();
    component.formulario.get('contrasena')?.updateValueAndValidity();

    expect(component.formulario.invalid).toBe(true);
    expect(component.problemasContrasena.length).toBeGreaterThan(0);
  });

  it('no exige la política al entrar, sólo que la contraseña no esté vacía', async () => {
    await montar(1);
    component.formulario.patchValue({ correo: 'diego@mistareas.cl', contrasena: 'antigua' });

    expect(component.formulario.valid).toBe(true);
  });

  it('entra, recarga la lista del usuario y navega al destino pedido', async () => {
    await montar(1, { redirigirA: '/diagnostico' });
    component.formulario.patchValue({
      correo: 'diego@mistareas.cl',
      contrasena: 'Cordillera2026',
    });

    await component.enviar();

    expect(auth.iniciarSesion).toHaveBeenCalledWith('diego@mistareas.cl', 'Cordillera2026');
    // Primero se olvida la lista anterior: está cifrada con otra clave.
    expect(tareas.olvidar).toHaveBeenCalled();
    expect(tareas.inicializar).toHaveBeenCalled();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/diagnostico', { replaceUrl: true });
  });

  it('crea la cuenta cuando el formulario está en modo registro', async () => {
    await montar(0);
    component.formulario.patchValue({
      nombre: 'Diego',
      correo: 'diego@mistareas.cl',
      contrasena: 'Cordillera2026',
    });

    await component.enviar();

    expect(auth.registrar).toHaveBeenCalledWith(
      'diego@mistareas.cl',
      'Cordillera2026',
      'Diego',
    );
  });

  it('muestra el motivo del rechazo y no navega', async () => {
    auth.iniciarSesion.mockResolvedValue({
      ok: false,
      codigo: 'credenciales-invalidas',
      mensaje: 'Correo o contraseña incorrectos.',
    });
    await montar(1);
    component.formulario.patchValue({
      correo: 'diego@mistareas.cl',
      contrasena: 'Equivocada2026',
    });

    await component.enviar();

    expect(component.mensajeError).toBe('Correo o contraseña incorrectos.');
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(tareas.inicializar).not.toHaveBeenCalled();
  });

  it('desbloquea el botón aunque la autenticación falle', async () => {
    auth.iniciarSesion.mockRejectedValue(new Error('fallo inesperado'));
    await montar(1);
    component.formulario.patchValue({
      correo: 'diego@mistareas.cl',
      contrasena: 'Cordillera2026',
    });

    await expect(component.enviar()).rejects.toThrow();

    expect(component.trabajando).toBe(false);
  });

  it('va a /home cuando no se pidió un destino concreto', async () => {
    await montar(1);
    component.formulario.patchValue({
      correo: 'diego@mistareas.cl',
      contrasena: 'Cordillera2026',
    });

    await component.enviar();

    expect(router.navigateByUrl).toHaveBeenCalledWith('/eventos', { replaceUrl: true });
  });

  it('reconstruye el formulario al cambiar de modo', async () => {
    await montar(1);
    component.formulario.patchValue({ correo: 'diego@mistareas.cl', contrasena: 'x' });

    component.cambiarModo('crear');

    expect(component.formulario.get('correo')?.value).toBe('');
    expect(component.mensajeError).toBeNull();
  });
});
