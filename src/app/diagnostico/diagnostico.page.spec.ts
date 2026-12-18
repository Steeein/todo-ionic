import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterModule } from '@angular/router';
import { ToastController } from '@ionic/angular/lazy';
import { vi } from 'vitest';

import { DiagnosticoPage } from './diagnostico.page';
import { DiagnosticoPageModule } from './diagnostico.module';
import { RegistroService } from '../core/registro.service';
import { RendimientoService } from '../core/rendimiento.service';
import { AuditoriaService, InformeAuditoria } from '../services/auditoria.service';
import { SincronizacionService } from '../services/sincronizacion.service';
import { silenciarConsola } from '../testing/consola';

/**
 * Pruebas de la pantalla de diagnóstico.
 *
 * Es la pantalla que se usa para depurar sobre el emulador, así que lo que
 * importa es que muestre fielmente lo que reportan los servicios y que no se
 * quede colgada cuando algo falla: un panel de diagnóstico que se rompe
 * justo cuando hay un problema no sirve de nada.
 */
describe('DiagnosticoPage', () => {
  let component: DiagnosticoPage;
  let fixture: ComponentFixture<DiagnosticoPage>;
  let restaurarConsola: () => void;
  let registro: RegistroService;

  const INFORME: InformeAuditoria = {
    ejecutadaEn: '2026-12-10T12:00:00.000Z',
    controles: [
      {
        id: 'M9-01',
        titulo: 'Los datos en el dispositivo están cifrados',
        referencia: 'OWASP M9: Insecure Data Storage',
        severidad: 'critica',
        estado: 'aprobado',
        detalle: 'Lo almacenado es un paquete AES-GCM-256.',
      },
    ],
    aprobados: 1,
    fallidos: 0,
    noAplicables: 0,
    puntaje: 100,
    hallazgosCriticos: [],
  };

  const auditoria = {
    ejecutar: vi.fn<() => Promise<InformeAuditoria>>(),
    exportar: vi.fn(() => 'informe en texto'),
  };
  const sincronizacion = {
    estadoConexion: vi.fn().mockResolvedValue({ enLinea: true, tipo: 'wifi' }),
  };
  const presentar = vi.fn().mockResolvedValue(undefined);
  const toast = { create: vi.fn().mockResolvedValue({ present: presentar }) };

  beforeEach(async () => {
    restaurarConsola = silenciarConsola();
    vi.clearAllMocks();
    auditoria.ejecutar.mockResolvedValue(INFORME);
    sincronizacion.estadoConexion.mockResolvedValue({ enLinea: true, tipo: 'wifi' });
    toast.create.mockResolvedValue({ present: presentar });

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [DiagnosticoPageModule, RouterModule.forRoot([])],
      providers: [
        { provide: AuditoriaService, useValue: auditoria },
        { provide: SincronizacionService, useValue: sincronizacion },
        { provide: ToastController, useValue: toast },
      ],
    }).compileComponents();

    registro = TestBed.inject(RegistroService);
    registro.limpiar();

    fixture = TestBed.createComponent(DiagnosticoPage);
    component = fixture.componentInstance;
    await component.ngOnInit();
    fixture.detectChanges();
  });

  afterEach(() => {
    component.ngOnDestroy();
    restaurarConsola();
  });

  it('se crea correctamente', () => {
    expect(component).toBeTruthy();
  });

  it('informa el estado de la conexión al abrirse', () => {
    expect(component.conexion).toEqual({ enLinea: true, tipo: 'wifi' });
  });

  it('refleja las entradas que publica el registro', () => {
    registro.info('Prueba', 'una entrada');

    expect(component.entradas.length).toBeGreaterThan(0);
    expect(component.conteo.info).toBeGreaterThan(0);
  });

  it('muestra primero las entradas más recientes', () => {
    registro.info('Prueba', 'primera');
    registro.info('Prueba', 'segunda');

    expect(component.entradasFiltradas[0].mensaje).toBe('segunda');
  });

  it('filtra el registro por nivel', () => {
    registro.debug('Prueba', 'detalle');
    registro.error('Prueba', 'problema');

    component.nivelFiltro = 'error';

    expect(component.entradasFiltradas).toHaveLength(1);
    expect(component.entradasFiltradas[0].nivel).toBe('error');
  });

  it('ejecuta la auditoría y guarda el informe', async () => {
    await component.ejecutarAuditoria();

    expect(auditoria.ejecutar).toHaveBeenCalled();
    expect(component.informe?.puntaje).toBe(100);
    expect(component.auditando).toBe(false);
  });

  it('avisa en tono de advertencia si la auditoría encuentra hallazgos graves', async () => {
    auditoria.ejecutar.mockResolvedValue({
      ...INFORME,
      fallidos: 1,
      puntaje: 50,
      hallazgosCriticos: [INFORME.controles[0]],
    });

    await component.ejecutarAuditoria();

    expect(toast.create).toHaveBeenCalledWith(expect.objectContaining({ color: 'warning' }));
  });

  it('desbloquea el botón aunque la auditoría falle', async () => {
    auditoria.ejecutar.mockRejectedValue(new Error('fallo'));

    await expect(component.ejecutarAuditoria()).rejects.toThrow();

    expect(component.auditando).toBe(false);
  });

  it('muestra el resumen de rendimiento que entrega el servicio', async () => {
    const rendimiento = TestBed.inject(RendimientoService);
    rendimiento.definirUmbral('operacion:lenta', 10);
    rendimiento.anotar('operacion:lenta', 500);

    await component.refrescar();

    const medicion = component.mediciones.find((m) => m.nombre === 'operacion:lenta');
    expect(medicion?.excedeUmbral).toBe(true);
  });

  it('limpia el registro cuando se le pide', () => {
    registro.info('Prueba', 'una entrada');

    component.limpiarRegistro();

    expect(component.entradas).toEqual([]);
  });

  it('deja rastro en el registro al provocar un error de prueba', async () => {
    // Se instala el mismo gancho global que la aplicación monta al arrancar,
    // para comprobar la cadena completa: botón -> evento del navegador ->
    // registro.
    registro.capturarErroresGlobales(window);

    component.provocarErrorDePrueba();
    await Promise.resolve();

    expect(component.entradas.some((e) => e.origen === 'Diagnostico')).toBe(true);
    const capturada = component.entradas.find((e) => e.origen === 'PromesaRechazada');
    expect(capturada?.nivel).toBe('error');
    expect(capturada?.mensaje).toContain('Error de prueba');
  });

  it('asigna un color distinto a cada nivel del registro', () => {
    expect(component.colorDeNivel('error')).toBe('danger');
    expect(component.colorDeNivel('aviso')).toBe('warning');
    expect(component.colorDeNivel('info')).toBe('primary');
    expect(component.colorDeNivel('debug')).toBe('medium');
  });

  it('asigna un color distinto a cada estado de control', () => {
    expect(component.colorDeControl('aprobado')).toBe('success');
    expect(component.colorDeControl('fallido')).toBe('danger');
    expect(component.colorDeControl('no-aplicable')).toBe('medium');
  });

  it('avisa sin romperse cuando el dispositivo no permite el portapapeles', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('no permitido')) },
      configurable: true,
    });

    await component.copiarRegistro();

    expect(toast.create).toHaveBeenCalledWith(expect.objectContaining({ color: 'warning' }));
  });

  it('copia el informe de auditoría al portapapeles', async () => {
    const escribir = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: escribir },
      configurable: true,
    });
    await component.ejecutarAuditoria();

    await component.copiarAuditoria();

    expect(auditoria.exportar).toHaveBeenCalledWith(INFORME);
    expect(escribir).toHaveBeenCalledWith('informe en texto');
  });

  it('no intenta copiar un informe que todavía no existe', async () => {
    const escribir = vi.fn();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: escribir },
      configurable: true,
    });

    await component.copiarAuditoria();

    expect(escribir).not.toHaveBeenCalled();
  });
});
