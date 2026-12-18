import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterModule } from '@angular/router';
import { ToastController } from '@ionic/angular/lazy';
import { BehaviorSubject } from 'rxjs';
import { vi } from 'vitest';

import { AccesibilidadService } from '../core/accesibilidad.service';
import {
  AvisoNotificacion,
  EstadoPush,
  PREFERENCIAS_NOTIFICACION_INICIALES,
  PreferenciasNotificacion,
} from '../models/notificacion.model';
import { EventoService } from '../services/evento.service';
import { NotificacionesService } from '../services/notificaciones.service';
import { PerfilService, PerfilUsuario } from '../services/perfil.service';
import { PerfilPage } from './perfil.page';
import { PerfilPageModule } from './perfil.module';

/**
 * Pruebas de la pantalla de perfil y preferencias.
 *
 * Lo central es que un cambio de preferencia **tenga efecto sobre lo ya
 * programado**: una preferencia que sólo se aplica a los eventos futuros deja
 * al usuario recibiendo avisos que creía haber apagado. Por eso se comprueba
 * que los campos que afectan a los recordatorios disparan la reprogramación y
 * los demás no, que recorrer la agenda cuesta y no aporta nada al cambiar la
 * hora del resumen diario.
 *
 * También se comprueba que el token de FCM nunca se muestra completo: en la
 * pantalla identifica al dispositivo del usuario.
 */
describe('PerfilPage', () => {
  let componente: PerfilPage;
  let fixture: ComponentFixture<PerfilPage>;

  const perfil$ = new BehaviorSubject<PerfilUsuario>({
    nombre: 'Diego',
    presentacion: '',
    zonaHoraria: 'America/Santiago',
    recordatorioFavorito: 60,
  });
  const preferencias$ = new BehaviorSubject<PreferenciasNotificacion>({
    ...PREFERENCIAS_NOTIFICACION_INICIALES,
  });
  const estadoPush$ = new BehaviorSubject<EstadoPush>({
    disponible: false,
    registrado: false,
    permiso: 'no-solicitado',
    token: null,
    ultimoError: null,
  });
  const avisos$ = new BehaviorSubject<AvisoNotificacion[]>([]);

  const perfilService = {
    perfil$,
    preferencias$,
    inicializar: vi.fn().mockResolvedValue(undefined),
    correo: vi.fn(() => 'diego@miseventos.cl'),
    guardarPerfil: vi.fn().mockResolvedValue(true),
    guardarPreferencias: vi.fn().mockResolvedValue(true),
  };

  const notificaciones = {
    estadoPush$,
    avisos$,
    registrarPush: vi.fn(),
    avisarAhora: vi.fn(),
    marcarLeido: vi.fn(),
    limpiarAvisos: vi.fn(),
  };

  const eventos = { reprogramarTodos: vi.fn().mockResolvedValue(0) };
  const accesibilidad = { anunciar: vi.fn() };

  const presentar = vi.fn().mockResolvedValue(undefined);
  const toastCtrl = { create: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    perfil$.next({
      nombre: 'Diego',
      presentacion: '',
      zonaHoraria: 'America/Santiago',
      recordatorioFavorito: 60,
    });
    preferencias$.next({ ...PREFERENCIAS_NOTIFICACION_INICIALES });
    estadoPush$.next({
      disponible: false,
      registrado: false,
      permiso: 'no-solicitado',
      token: null,
      ultimoError: null,
    });
    avisos$.next([]);
    perfilService.guardarPerfil.mockResolvedValue(true);
    perfilService.guardarPreferencias.mockResolvedValue(true);
    eventos.reprogramarTodos.mockResolvedValue(0);
    notificaciones.registrarPush.mockResolvedValue({
      disponible: true,
      registrado: true,
      permiso: 'concedido',
      token: 'token',
      ultimoError: null,
    });
    notificaciones.avisarAhora.mockResolvedValue({
      id: 'a1',
      canal: 'local',
      titulo: 'Aviso de prueba',
      cuerpo: '',
      fecha: new Date().toISOString(),
      eventoId: null,
      datos: {},
      leido: false,
    });
    toastCtrl.create.mockResolvedValue({ present: presentar });

    await TestBed.configureTestingModule({
      imports: [PerfilPageModule, RouterModule.forRoot([])],
      providers: [
        { provide: PerfilService, useValue: perfilService },
        { provide: NotificacionesService, useValue: notificaciones },
        { provide: EventoService, useValue: eventos },
        { provide: AccesibilidadService, useValue: accesibilidad },
        { provide: ToastController, useValue: toastCtrl },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PerfilPage);
    componente = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('se crea', () => {
    expect(componente).toBeTruthy();
  });

  describe('perfil', () => {
    it('muestra lo que publica el servicio', () => {
      perfil$.next({
        nombre: 'Claudio',
        presentacion: 'Estudiante',
        zonaHoraria: 'America/Santiago',
        recordatorioFavorito: 30,
      });

      expect(componente.perfil.nombre).toBe('Claudio');
    });

    it('muestra el correo de la cuenta', async () => {
      await componente.ngOnInit();

      expect(componente.correo).toBe('diego@miseventos.cl');
    });

    it('guarda el perfil y lo anuncia', async () => {
      await componente.guardarPerfil();

      expect(perfilService.guardarPerfil).toHaveBeenCalledWith(componente.perfil);
      expect(accesibilidad.anunciar).toHaveBeenCalledWith('Perfil guardado.', false);
    });

    it('avisa en rojo si no se pudo guardar', async () => {
      perfilService.guardarPerfil.mockResolvedValue(false);

      await componente.guardarPerfil();

      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        'No se pudo guardar el perfil.',
        true,
      );
    });

    it('no guarda dos veces si se pulsa dos veces seguidas', async () => {
      let liberar: (valor: boolean) => void = () => undefined;
      perfilService.guardarPerfil.mockReturnValue(
        new Promise<boolean>((cumplir) => (liberar = cumplir)),
      );

      const primera = componente.guardarPerfil();
      await componente.guardarPerfil();
      liberar(true);
      await primera;

      expect(perfilService.guardarPerfil).toHaveBeenCalledTimes(1);
    });

    it('deja de marcar como guardando aunque falle', async () => {
      perfilService.guardarPerfil.mockRejectedValue(new Error('fallo'));

      await expect(componente.guardarPerfil()).rejects.toThrow();

      expect(componente.guardandoPerfil).toBe(false);
    });
  });

  describe('preferencias de notificación', () => {
    it('guarda sólo el campo que cambió', async () => {
      await componente.cambiar('resumenDiario', true);

      expect(perfilService.guardarPreferencias).toHaveBeenCalledWith({ resumenDiario: true });
    });

    it('reprograma la agenda cuando el cambio afecta a los recordatorios', async () => {
      eventos.reprogramarTodos.mockResolvedValue(4);

      await componente.cambiar('recordatorios', false, true);

      expect(eventos.reprogramarTodos).toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('4 recordatorio(s) reprogramado(s)'),
        false,
      );
    });

    it('no reprograma cuando el cambio no lo necesita', async () => {
      // Recorrer todos los eventos cuesta y no aporta nada al cambiar la hora
      // del resumen diario.
      await componente.cambiar('horaResumen', '09:00');

      expect(eventos.reprogramarTodos).not.toHaveBeenCalled();
    });

    it('informa cuando la reprogramación no dejó avisos activos', async () => {
      eventos.reprogramarTodos.mockResolvedValue(0);

      await componente.cambiar('activas', false, true);

      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('No quedaron recordatorios activos'),
        false,
      );
    });

    it('no reprograma si la preferencia no se pudo guardar', async () => {
      perfilService.guardarPreferencias.mockResolvedValue(false);

      await componente.cambiar('recordatorios', false, true);

      expect(eventos.reprogramarTodos).not.toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        'No se pudo guardar la preferencia.',
        true,
      );
    });

    it('refleja al instante el cambio en la pantalla', async () => {
      await componente.cambiar('resumenDiario', true);

      expect(componente.preferencias?.resumenDiario).toBe(true);
    });

    it('sabe si los avisos están encendidos', () => {
      preferencias$.next({ ...PREFERENCIAS_NOTIFICACION_INICIALES, activas: false });

      expect(componente.avisosActivos).toBe(false);
    });
  });

  describe('notificaciones push', () => {
    it('registra el dispositivo e informa el resultado', async () => {
      await componente.registrarPush();

      expect(notificaciones.registrarPush).toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        'Dispositivo registrado en el servicio de notificaciones.',
        false,
      );
    });

    it('muestra el motivo cuando el registro no prospera', async () => {
      notificaciones.registrarPush.mockResolvedValue({
        disponible: false,
        registrado: false,
        permiso: 'no-disponible',
        token: null,
        ultimoError: 'El servicio push sólo está disponible en el dispositivo.',
      });

      await componente.registrarPush();

      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        'El servicio push sólo está disponible en el dispositivo.',
        false,
      );
    });

    it('no registra dos veces a la vez', async () => {
      let liberar: (valor: unknown) => void = () => undefined;
      notificaciones.registrarPush.mockReturnValue(
        new Promise((cumplir) => (liberar = cumplir)),
      );

      const primera = componente.registrarPush();
      await componente.registrarPush();
      liberar({ registrado: true });
      await primera;

      expect(notificaciones.registrarPush).toHaveBeenCalledTimes(1);
    });

    it('nunca muestra el token completo', () => {
      // Completo identifica al dispositivo del usuario.
      const completo = 'fZ1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789';
      estadoPush$.next({
        disponible: true,
        registrado: true,
        permiso: 'concedido',
        token: completo,
        ultimoError: null,
      });

      expect(componente.tokenVisible).not.toBe(completo);
      expect(componente.tokenVisible).toContain('…');
    });

    it('dice "sin token" cuando no hay ninguno', () => {
      expect(componente.tokenVisible).toBe('sin token');
    });

    it('el aviso de prueba recorre la cadena completa', async () => {
      await componente.probarAviso();

      expect(notificaciones.avisarAhora).toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(
        expect.stringContaining('canal "local"'),
        false,
      );
    });
  });

  describe('bandeja de avisos', () => {
    it('muestra los avisos publicados', () => {
      avisos$.next([
        {
          id: 'a1',
          canal: 'push',
          titulo: 'Evento cancelado',
          cuerpo: '',
          fecha: new Date().toISOString(),
          eventoId: 'e1',
          datos: {},
          leido: false,
        },
      ]);

      expect(componente.avisos).toHaveLength(1);
    });

    it('marcar como leído lo anuncia al lector de pantalla', () => {
      componente.marcarLeido({ id: 'a1' } as AvisoNotificacion);

      expect(notificaciones.marcarLeido).toHaveBeenCalledWith('a1');
      expect(accesibilidad.anunciar).toHaveBeenCalledWith('Aviso marcado como leído.');
    });

    it('vaciar la bandeja también se anuncia', () => {
      componente.limpiarAvisos();

      expect(notificaciones.limpiarAvisos).toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith('Bandeja de avisos vaciada.');
    });

    it('traduce el canal a algo que el usuario entienda', () => {
      expect(componente.textoCanal('push')).toContain('servidor');
      expect(componente.textoCanal('local')).toContain('teléfono');
      expect(componente.textoCanal('navegador')).toBe('navegador');
    });

    it('muestra la hora del aviso', () => {
      expect(componente.horaLegible('2026-03-15T19:00:00.000Z')).toMatch(/\d{2}/);
    });
  });

  it('se da de baja de todas las suscripciones al cerrarse', () => {
    componente.ngOnDestroy();

    avisos$.next([
      {
        id: 'a2',
        canal: 'push',
        titulo: 'Nuevo',
        cuerpo: '',
        fecha: new Date().toISOString(),
        eventoId: null,
        datos: {},
        leido: false,
      },
    ]);

    expect(componente.avisos).toHaveLength(0);
  });
});
