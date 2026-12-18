import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterModule } from '@angular/router';
import { ToastController } from '@ionic/angular/lazy';
import { BehaviorSubject } from 'rxjs';
import { vi } from 'vitest';

import { AccesibilidadService } from '../core/accesibilidad.service';
import {
  ComprobacionAccesibilidad,
  InformeAccesibilidad,
  PREFERENCIAS_ACCESIBILIDAD_INICIALES,
  PreferenciasAccesibilidad,
} from '../models/accesibilidad.model';
import { AuditoriaAccesibilidadService } from '../services/auditoria-accesibilidad.service';
import { CompartirService } from '../services/compartir.service';
import { AccesibilidadPage, PARES_DE_COLOR } from './accesibilidad.page';
import { AccesibilidadPageModule } from './accesibilidad.module';

/**
 * Pruebas de la pantalla de accesibilidad.
 *
 * Dos comportamientos son el motivo de que esta pantalla exista y se prueban
 * en consecuencia:
 *
 *  - **La vista previa en vivo.** Mover el control de tamaño aplica el cambio
 *    sin guardarlo. No es un lujo: alguien que sube el texto necesita ver si
 *    le sirve antes de pulsar un botón que quizá ya no alcance a leer.
 *  - **La auditoría sobre el documento completo**, y no sólo sobre esta
 *    página: el menú lateral, la barra superior y el enlace de salto están
 *    fuera de la pantalla actual y se repiten en todas.
 */
describe('AccesibilidadPage', () => {
  let componente: AccesibilidadPage;
  let fixture: ComponentFixture<AccesibilidadPage>;

  const preferencias$ = new BehaviorSubject<PreferenciasAccesibilidad>({
    ...PREFERENCIAS_ACCESIBILIDAD_INICIALES,
  });

  const accesibilidad = {
    preferencias$,
    inicializar: vi.fn().mockResolvedValue({ ...PREFERENCIAS_ACCESIBILIDAD_INICIALES }),
    guardar: vi.fn().mockResolvedValue({ ...PREFERENCIAS_ACCESIBILIDAD_INICIALES }),
    restablecer: vi.fn().mockResolvedValue({ ...PREFERENCIAS_ACCESIBILIDAD_INICIALES }),
    aplicar: vi.fn(),
    anunciar: vi.fn(),
  };

  function comprobacion(estado: ComprobacionAccesibilidad['estado']): ComprobacionAccesibilidad {
    return {
      id: 'prueba',
      descripcion: 'Una comprobación',
      criterio: { codigo: '1.1.1', nombre: 'Contenido no textual', nivel: 'A' },
      estado,
      detalle: 'detalle',
      incumplimientos: estado === 'fallida' ? 1 : 0,
    };
  }

  const informe: InformeAccesibilidad = {
    generadoEn: new Date().toISOString(),
    pantalla: 'Accesibilidad',
    comprobaciones: [comprobacion('aprobada'), comprobacion('fallida')],
    aprobadas: 1,
    fallidas: 1,
    noAplicables: 0,
    cumplimiento: 50,
  };

  const auditoria = {
    ejecutar: vi.fn(() => informe),
    exportar: vi.fn(() => 'Informe de prueba'),
  };

  const compartir = {
    copiar: vi.fn().mockResolvedValue({
      ok: true,
      mensaje: 'Se copió el informe.',
      via: 'portapapeles',
    }),
  };

  const presentar = vi.fn().mockResolvedValue(undefined);
  const toastCtrl = { create: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    preferencias$.next({ ...PREFERENCIAS_ACCESIBILIDAD_INICIALES });
    accesibilidad.inicializar.mockResolvedValue({ ...PREFERENCIAS_ACCESIBILIDAD_INICIALES });
    accesibilidad.guardar.mockResolvedValue({ ...PREFERENCIAS_ACCESIBILIDAD_INICIALES });
    auditoria.ejecutar.mockReturnValue(informe);
    compartir.copiar.mockResolvedValue({
      ok: true,
      mensaje: 'Se copió el informe.',
      via: 'portapapeles',
    });
    toastCtrl.create.mockResolvedValue({ present: presentar });

    await TestBed.configureTestingModule({
      imports: [AccesibilidadPageModule, RouterModule.forRoot([])],
      providers: [
        { provide: AccesibilidadService, useValue: accesibilidad },
        { provide: AuditoriaAccesibilidadService, useValue: auditoria },
        { provide: CompartirService, useValue: compartir },
        { provide: ToastController, useValue: toastCtrl },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AccesibilidadPage);
    componente = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('se crea', () => {
    expect(componente).toBeTruthy();
  });

  describe('ajustes', () => {
    it('muestra las preferencias que publica el servicio', () => {
      preferencias$.next({ ...PREFERENCIAS_ACCESIBILIDAD_INICIALES, escalaTexto: 1.5 });

      expect(componente.preferencias?.escalaTexto).toBe(1.5);
      expect(componente.porcentajeEscala).toBe(150);
    });

    it('la vista previa aplica sin guardar', () => {
      componente.previsualizarEscala(1.8);

      expect(accesibilidad.aplicar).toHaveBeenCalledWith(
        expect.objectContaining({ escalaTexto: 1.8 }),
      );
      expect(accesibilidad.guardar).not.toHaveBeenCalled();
    });

    it('la vista previa ignora un valor que no es número', () => {
      componente.previsualizarEscala('mucho');

      expect(accesibilidad.aplicar).not.toHaveBeenCalled();
    });

    it('al soltar el control se guarda y se anuncia el porcentaje', async () => {
      await componente.confirmarEscala(1.5);

      expect(accesibilidad.guardar).toHaveBeenCalledWith({ escalaTexto: 1.5 });
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('150 %'),
      );
    });

    it('no guarda una escala ilegible', async () => {
      await componente.confirmarEscala('grande');

      expect(accesibilidad.guardar).not.toHaveBeenCalled();
    });

    it('cambiar un interruptor guarda sólo ese campo', async () => {
      await componente.cambiar('altoContraste', true);

      expect(accesibilidad.guardar).toHaveBeenCalledWith({ altoContraste: true });
    });

    it('restablecer vuelve a los valores iniciales y lo dice', async () => {
      await componente.restablecer();

      expect(accesibilidad.restablecer).toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('restablecieron'),
      );
    });

    it('la prueba de anuncio escribe en la región de estado', async () => {
      await componente.probarAnuncio();

      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('Prueba de anuncio'),
      );
    });

    it('sin preferencias cargadas el porcentaje no revienta', () => {
      componente.preferencias = null;

      expect(componente.porcentajeEscala).toBe(100);
    });
  });

  describe('auditoría', () => {
    it('analiza el documento completo, no sólo esta pantalla', async () => {
      await componente.auditar();

      expect(auditoria.ejecutar).toHaveBeenCalledWith(document, 'Accesibilidad');
      expect(componente.informe?.cumplimiento).toBe(50);
    });

    it('anuncia el resultado con el porcentaje y los fallos', async () => {
      await componente.auditar();

      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('50 % de cumplimiento'),
      );
    });

    it('no lanza dos auditorías a la vez', async () => {
      const primera = componente.auditar();
      await componente.auditar();
      await primera;

      expect(auditoria.ejecutar).toHaveBeenCalledTimes(1);
    });

    it('deja de marcar como auditando aunque falle', async () => {
      auditoria.ejecutar.mockImplementation(() => {
        throw new Error('fallo');
      });

      await expect(componente.auditar()).rejects.toThrow();

      expect(componente.auditando).toBe(false);
    });

    it('cada estado tiene color e icono propios', () => {
      expect(componente.colorDe(comprobacion('aprobada'))).toBe('success');
      expect(componente.colorDe(comprobacion('fallida'))).toBe('danger');
      expect(componente.colorDe(comprobacion('no-aplicable'))).toBe('medium');

      expect(componente.iconoDe(comprobacion('aprobada'))).toContain('checkmark');
      expect(componente.iconoDe(comprobacion('fallida'))).toContain('alert');
      expect(componente.iconoDe(comprobacion('no-aplicable'))).toContain('remove');
    });

    it('copiar el informe incluye el contraste de la paleta', async () => {
      await componente.auditar();

      await componente.copiarInforme();

      const texto = compartir.copiar.mock.calls[0][0] as string;
      expect(texto).toContain('Informe de prueba');
      expect(texto).toContain('Contraste de la paleta:');
      expect(texto).toContain(PARES_DE_COLOR[0].nombre);
    });

    it('sin informe no hay nada que copiar', async () => {
      await componente.copiarInforme();

      expect(compartir.copiar).not.toHaveBeenCalled();
    });
  });

  describe('paleta de colores', () => {
    it('calcula la razón de contraste de cada par', () => {
      for (const par of PARES_DE_COLOR) {
        expect(componente.contraste(par)).toBeGreaterThan(1);
      }
    });

    it('declara que cada par del tema cumple su mínimo', () => {
      // Es la misma comprobación que hace la suite de la auditoría, pero vista
      // desde la pantalla: lo que el usuario lee tiene que coincidir con lo
      // que el tema promete.
      for (const par of PARES_DE_COLOR) {
        expect(componente.cumple(par)).toBe(true);
      }
    });

    it('detecta un par que no contrasta', () => {
      expect(componente.cumple({ frente: '#cccccc', fondo: '#ffffff', minimo: 4.5 })).toBe(false);
    });

    it('un color ilegible da contraste cero en vez de romper la pantalla', () => {
      expect(componente.contraste({ frente: 'azul marino', fondo: '#fff' })).toBe(0);
    });
  });

  it('se da de baja de la suscripción al cerrarse', () => {
    componente.ngOnDestroy();

    preferencias$.next({ ...PREFERENCIAS_ACCESIBILIDAD_INICIALES, escalaTexto: 2 });

    expect(componente.preferencias?.escalaTexto).toBe(1);
  });
});
