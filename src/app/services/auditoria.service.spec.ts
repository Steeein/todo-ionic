import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AlmacenamientoService } from './almacenamiento.service';
import { ApiService } from './api.service';
import { AuditoriaService } from './auditoria.service';
import { AuthService } from '../core/auth.service';
import { RegistroService } from '../core/registro.service';
import { crearTarea } from '../testing/fabricas';
import { silenciarConsola } from '../testing/consola';
import { bodega, dobles, reiniciarPlugins } from '../testing/plugins';

/**
 * Pruebas de la auditoría de seguridad.
 *
 * Aquí se verifica el verificador: que cada control detecte de verdad la
 * condición que dice comprobar. Un control que siempre aprueba es peor que no
 * tener control, porque da una falsa sensación de seguridad; por eso varias
 * pruebas rompen a propósito una defensa y comprueban que el control
 * correspondiente pasa a fallido.
 */
vi.mock('@capacitor/camera', () => import('../testing/plugins').then((m) => m.camara()));
vi.mock('@capacitor/geolocation', () => import('../testing/plugins').then((m) => m.geolocalizacion()));
vi.mock('@capacitor/motion', () => import('../testing/plugins').then((m) => m.movimiento()));
vi.mock('@capacitor/filesystem', () => import('../testing/plugins').then((m) => m.sistemaDeArchivos()));
vi.mock('@capacitor/network', () => import('../testing/plugins').then((m) => m.red()));
vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

describe('AuditoriaService (auditoría de seguridad)', () => {
  let restaurarConsola: () => void;
  let auditoria: AuditoriaService;
  let auth: AuthService;
  let almacenamiento: AlmacenamientoService;
  let api: ApiService;

  beforeEach(async () => {
    restaurarConsola = silenciarConsola();
    reiniciarPlugins();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: { origenEsSeguro: vi.fn(() => true) } }],
    });
    auditoria = TestBed.inject(AuditoriaService);
    auth = TestBed.inject(AuthService);
    almacenamiento = TestBed.inject(AlmacenamientoService);
    api = TestBed.inject(ApiService);
  });

  afterEach(() => {
    restaurarConsola();
  });

  it('comprueba el saneamiento del registro también con el nivel de producción', async () => {
    // En producción el registro descarta las entradas `debug`. El control
    // M8-01 escribía a ese nivel y después no encontraba su propia entrada:
    // daba fallido en el dispositivo sin que hubiera nada roto. Esta prueba
    // fija el nivel de producción para que la regresión no vuelva.
    const registro = TestBed.inject(RegistroService);
    registro.configurarNivel('aviso');

    const informe = await auditoria.ejecutar();
    const control = informe.controles.find((c) => c.id === 'M8-01');

    expect(control?.estado).toBe('aprobado');
  });

  it('ejecuta todos los controles y entrega un puntaje', async () => {
    const informe = await auditoria.ejecutar();

    expect(informe.controles.length).toBeGreaterThanOrEqual(12);
    expect(informe.puntaje).toBeGreaterThanOrEqual(0);
    expect(informe.puntaje).toBeLessThanOrEqual(100);
    expect(informe.aprobados + informe.fallidos + informe.noAplicables).toBe(
      informe.controles.length,
    );
  });

  it('no deja ningún hallazgo crítico ni alto con la configuración actual', async () => {
    await auth.registrar('diego@mistareas.cl', 'Cordillera2026', 'Diego');
    await almacenamiento.guardar([crearTarea({ titulo: 'Tarea con datos' })]);

    const informe = await auditoria.ejecutar();

    expect(informe.hallazgosCriticos).toEqual([]);
  });

  it('cada control cita la categoría de OWASP que cubre', async () => {
    const informe = await auditoria.ejecutar();

    informe.controles.forEach((control) => {
      expect(control.referencia).toMatch(/OWASP/);
      expect(control.id).toMatch(/^M\d+-\d+$/);
      expect(control.detalle.length).toBeGreaterThan(10);
    });
  });

  it('comprueba que el almacenamiento del dispositivo está cifrado', async () => {
    await auth.registrar('diego@mistareas.cl', 'Cordillera2026', 'Diego');
    await almacenamiento.guardar([crearTarea({ titulo: 'Comprar pan' })]);

    const informe = await auditoria.ejecutar();
    const control = informe.controles.find((c) => c.id === 'M9-01');

    expect(control?.estado).toBe('aprobado');
  });

  it('detecta si en el dispositivo quedaran tareas sin cifrar', async () => {
    await auth.registrar('diego@mistareas.cl', 'Cordillera2026', 'Diego');
    const sesion = auth.sesionActual()!;
    // Se simula un fallo de la defensa: datos escritos en claro.
    bodega.set(`tareas:${sesion.id}`, JSON.stringify([{ titulo: 'Comprar pan' }]));

    const informe = await auditoria.ejecutar();
    const control = informe.controles.find((c) => c.id === 'M9-01');

    expect(control?.estado).toBe('fallido');
    expect(informe.hallazgosCriticos.map((c) => c.id)).toContain('M9-01');
  });

  it('detecta un origen de API sin HTTPS', async () => {
    vi.mocked(api.origenEsSeguro).mockReturnValue(false);

    const informe = await auditoria.ejecutar();
    const control = informe.controles.find((c) => c.id === 'M5-02');

    expect(control?.estado).toBe('fallido');
    expect(control?.severidad).toBe('critica');
  });

  it('confirma que la fuerza bruta queda bloqueada', async () => {
    const informe = await auditoria.ejecutar();
    const control = informe.controles.find((c) => c.id === 'M1-02');

    expect(control?.estado).toBe('aprobado');
    expect(control?.detalle).toContain('bloqueada');
  });

  it('confirma que el archivo de usuarios no guarda contraseñas', async () => {
    await auth.registrar('diego@mistareas.cl', 'Cordillera2026', 'Diego');

    const informe = await auditoria.ejecutar();
    const control = informe.controles.find((c) => c.id === 'M1-03');

    expect(control?.estado).toBe('aprobado');
  });

  it('marca como no aplicable lo que todavía no se puede comprobar', async () => {
    const informe = await auditoria.ejecutar();

    // Sin usuarios ni tareas, los controles sobre datos almacenados no aplican.
    expect(informe.noAplicables).toBeGreaterThan(0);
  });

  it('exporta el informe como texto con el puntaje y cada control', async () => {
    const informe = await auditoria.ejecutar();

    const texto = auditoria.exportar(informe);

    expect(texto).toContain('Auditoría de seguridad');
    expect(texto).toContain(`${informe.puntaje}%`);
    expect(texto).toContain('M9-01');
    expect(texto).toContain('OWASP');
  });
});
